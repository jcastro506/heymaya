/** One opt-in metadata request for the same public post as recordedShapes.
 * No download, no creator information or URLs in reports, no external output except the fixed lookup. */
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { convexTest } from "convex-test";
import { afterAll, it, expect, vi } from "vitest";
import schema from "../../convex/schema";
import { internal } from "../../convex/_generated/api";
import { observationKey } from "../../convex/agent/publicWatch";
import { modules } from "../_modules";
import { seedCreator } from "../lib/creatorRow";

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("coalesces real post detail across accounts and records exactly one charge", async () => {
  const key = process.env.SCRAPE_CREATORS_API_KEY || parseEnv(readFileSync(".env.local", "utf8")).SCRAPE_CREATORS_API_KEY;
  if (!key) throw Error("Missing development source key");
  vi.stubEnv("ENVIRONMENT_NAME", "local");
  vi.stubEnv("SCRAPE_CREATORS_API_KEY", key);
  vi.stubEnv("SCRAPE_CREATORS_BASE_URL", "https://api.scrapecreators.com");
  vi.stubEnv("SCRAPE_FIXTURES", undefined);
  const handle = "stoolpresidente",
    postId = "7499229683859426602";
  const url = "https://www.tiktok.com/@" + handle + "/video/" + postId;
  const link = { platform: "tiktok", handle, postId, url } as const;
  const request = globalThis.fetch;
  let calls = 0;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(input instanceof Request ? input.url : String(input));
    if (
      u.origin !== "https://api.scrapecreators.com" ||
      u.pathname !== "/v2/tiktok/video" ||
      u.searchParams.get("url") !== url ||
      Array.from(u.searchParams.keys()).some((key) => key !== "url") ||
      ++calls !== 1
    )
      throw Error("Only one metadata request allowed");
    return request(input, { ...init, redirect: "error" });
  });
  const t = convexTest(schema, modules);
  const users = await t.run(async (ctx) => [await seedCreator(ctx, "test-one"), await seedCreator(ctx, "test-two")]);
  const info = await Promise.all(
    users.map((creatorId, i) =>
      t.action(internal.reads.read.read, {
        creatorId,
        kind: "post.info",
        params: { platform: "tiktok", url: url + (i ? "?ref=testing" : ""), slot: "metrics" },
      }),
    ),
  );
  const spend = await t.run(async (ctx) =>
    (await ctx.db.query("costEvents").collect()).map((e) => ({
      ok: e.succeeded,
      units: e.units,
      usd: e.costUsd,
      source: e.costSource,
    })),
  );
  const eligible = Boolean(await observationKey(link, info[1], Date.now()));
  console.log("DETAIL_RESULT " + JSON.stringify({ calls, spend, eligible, cached: info.map((x) => x.cached) }));
  expect(calls).toBe(1);
  expect(spend).toHaveLength(1);
  expect(spend[0].ok).toBe(true);
  expect(info[0].fetchedAt === info[1].fetchedAt).toBe(true);
  expect(info[0].key === info[1].key).toBe(true);
  expect(info.filter((x) => x.cached)).toHaveLength(1);
  expect(eligible).toBe(true);
});
