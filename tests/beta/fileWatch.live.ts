/** Opt in to one direct Files API round trip with an eight-second synthetic draft. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { convexTest } from "convex-test";
import { afterAll, it, expect, vi } from "vitest";
import schema from "../../convex/schema";
import type { ActionCtx } from "../../convex/_generated/server";
import { uploadFile, releaseFile } from "../../convex/integrations/gemini/client";
import { watchBytes } from "../../convex/agent/opinion";
import { durationOfBlob } from "../../convex/lib/cutList";
import { modules } from "../_modules";
import { seedCreator } from "../lib/creatorRow";

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("watches a generated draft by reference, meters it privately and verifies file removal", async () => {
  const apiKey = process.env.GOOGLE_API_KEY || parseEnv(readFileSync(".env.local", "utf8")).GOOGLE_API_KEY;
  if (!apiKey) throw Error("Missing direct API key");
  vi.stubEnv("GOOGLE_API_KEY", apiKey);
  vi.stubEnv("ENVIRONMENT_NAME", "local");
  const bytes = new Blob(
    [
      Uint8Array.from(
        Buffer.from(
          execFileSync(process.execPath, ["scripts/draft-studio.mjs", "--fixture"], { encoding: "utf8" }).trim(),
          "base64",
        ),
      ),
    ],
    { type: "video/mp4" },
  );
  const duration = await durationOfBlob(bytes);
  expect(duration).toBe(8);
  const request = globalThis.fetch;
  let removed = false,
    calls = 0;
  let issued: string | undefined;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(input instanceof Request ? input.url : String(input));
    if (
      u.origin !== "https://generativelanguage.googleapis.com" ||
      ++calls > 30 ||
      (init?.method === "DELETE" && (!issued || u.href !== issued))
    )
      throw Error("Unexpected request");
    const res = await request(input, { ...init, redirect: "error" });
    if (init?.method === "DELETE" && res.ok) removed = true;
    if (
      u.pathname.startsWith("/upload/") &&
      res.ok &&
      new Headers(init?.headers).get("x-goog-upload-command") === "upload, finalize"
    )
      issued = ((await res.clone().json()) as { file: { uri: string } }).file.uri;
    return res;
  });
  const t = convexTest(schema, modules);
  const owner = await t.run((ctx) => seedCreator(ctx, "fixture"));
  const c = { runQuery: t.query, runMutation: t.mutation } as unknown as ActionCtx;
  try {
    const upload = await uploadFile({ apiKey, bytes, mimeType: "video/mp4" });
    if (!upload.ok) throw Error(upload.reason);
    const response = await watchBytes(
      c,
      owner,
      "watch_finish",
      { fileUri: upload.uri, duration: duration! },
      "video/mp4",
      'Return only JSON {"opening":"first visual","ending":"last visual"}',
      700,
    );
    const events = await t.run((ctx) => ctx.db.query("costEvents").collect());
    console.log(
      "FILE_RESULT " +
        JSON.stringify({
          removed,
          calls,
          usage: events.map((e) => ({
            personal: e.creatorId === owner,
            kind: e.kind,
            usd: e.costUsd,
            seconds: e.mediaSeconds,
            ms: e.latencyMs,
          })),
          observations: response.text?.slice(0, 420),
        }),
    );
    expect(response.text).toMatch(/red/i);
    expect(response.text).toMatch(/green/i);
    expect(events.every((e) => e.creatorId === owner && e.mediaSeconds === 8 && e.kind.startsWith("watch_finish:"))).toBe(
      true,
    );
    expect(events.some((e) => e.costUsd > 0)).toBe(true);
    expect(removed).toBe(true);
    const check = await fetch(upload.uri, { headers: { "x-goog-api-key": apiKey } });
    expect([403, 404]).toContain(check.status);
  } finally {
    if (issued && !removed) await releaseFile(issued, apiKey);
  }
});
