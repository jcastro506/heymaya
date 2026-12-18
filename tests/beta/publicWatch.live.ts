/** npx vitest run --config tests/beta/live.config.ts tests/beta/publicWatch.live.ts
 * Opt-in. The only external request is a direct Gemini watch of generated blocks.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { convexTest } from "convex-test";
import { afterAll, expect, it, vi } from "vitest";
import schema from "../../convex/schema";
import type { ActionCtx } from "../../convex/_generated/server";
import { watchBytes } from "../../convex/agent/opinion";
import { linkedWatch } from "../../convex/agent/publicWatch";
import { modules } from "../_modules";
import { seedCreator } from "../lib/creatorRow";

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("charges a live observation once and serves another creator from a validated hit", async () => {
  const key = process.env.GOOGLE_API_KEY || parseEnv(readFileSync(".env.local", "utf8")).GOOGLE_API_KEY;
  if (!key) throw Error("Missing direct video API key");
  vi.stubEnv("GOOGLE_API_KEY", key);
  vi.stubEnv("ENVIRONMENT_NAME", "local");
  const mp4 = Buffer.from(
    execFileSync(process.execPath, ["scripts/draft-studio.mjs", "--fixture"], { encoding: "utf8" }).trim(),
    "base64",
  );
  const link = {
    platform: "tiktok",
    handle: "testblocks",
    postId: "123456",
    url: "https://www.tiktok.com/@testblocks/video/123456",
  } as const;
  const value = {
    ...link,
    visibility: "public",
    authorHandle: link.handle,
    mediaType: "video",
    postedAt: Date.now() - 60_000,
    videoDurationSec: 8,
    videoUrl: "https://media.example.invalid/fixture.mp4",
  };
  const request = globalThis.fetch;
  let reads = 0,
    calls = 0;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.href === value.videoUrl) {
      reads++;
      return Promise.resolve(new Response(Uint8Array.from(mp4), { headers: { "content-type": "video/mp4" } }));
    }
    if (
      url.origin !== "https://generativelanguage.googleapis.com" ||
      !/^\/v1beta\/models\/gemini-[\w.-]+:generateContent$/.test(url.pathname) ||
      ++calls > 2
    )
      throw Error("Only the generated watch is allowed");
    return request(input, { ...init, redirect: "error" });
  });
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => [await seedCreator(ctx, "a"), await seedCreator(ctx, "b")]);
  const ctx = {
    runQuery: t.query,
    runMutation: t.mutation,
    runAction: async () => ({ value, key: "post.info:blocks", fetchedAt: Date.now() }),
  } as unknown as ActionCtx;
  const results = [];
  for (const id of ids)
    results.push(
      await linkedWatch(ctx, id, link, (bytes, mime, prompt, shared, seconds) =>
        watchBytes(ctx, id, "watch_link", bytes, mime, prompt, 900, { shared, seconds }),
      ),
    );
  const data = await t.run(async (ctx) => ({
    ledger: (await ctx.db.query("costEvents").collect()).map((e) => ({
      kind: e.kind,
      usd: e.costUsd,
      source: e.costSource,
      ms: e.latencyMs,
      ok: e.succeeded,
      cohort: e.cohort,
      personal: !!e.creatorId,
      seconds: e.mediaSeconds,
      input: e.promptTokens,
      output: e.completionTokens,
    })),
    rows: (await ctx.db.query("readCache").collect()).length,
    messages: (await ctx.db.query("messages").take(1)).length,
  }));
  const card = results[0].card;
  console.log("WATCH_RESULT " + JSON.stringify({ reads, calls, ...data, card }));
  expect(data.messages).toBe(0);
  expect(data.ledger).toHaveLength(calls);
  expect(data.ledger.filter((e) => e.ok)).toHaveLength(1);
  expect(data.ledger.every((e) => e.cohort === "shared" && !e.personal && e.seconds === 8)).toBe(true);
  expect(data.ledger.some((e) => e.usd > 0)).toBe(true);
  expect(data.rows).toBe(1);
  expect(reads).toBe(1);
  expect(results.map((x) => x.reused)).toEqual([false, true]);
  expect(card).toEqual(results[1].card);
  expect(JSON.stringify(card)).toMatch(/red/i);
  expect(JSON.stringify(card)).toMatch(/green/i);
  expect(JSON.stringify(card)).not.toMatch(/testblocks|fixture|https/);
});
