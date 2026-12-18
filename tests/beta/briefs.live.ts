/** npx vitest run --config tests/beta/live.config.ts tests/beta/briefs.live.ts */
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { convexTest } from "convex-test";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import schema from "../../convex/schema";
import { internal } from "../../convex/_generated/api";
import * as llm from "../../convex/core/llm";
import { CASES } from "../../convex/eval/briefBench";
import { modules } from "../_modules";

beforeAll(() => {
  const key = process.env.OPENROUTER_API_KEY || parseEnv(readFileSync(".env.local", "utf8")).OPENROUTER_API_KEY;
  if (!key) throw Error("Missing OpenRouter key");
  vi.stubEnv("OPENROUTER_API_KEY", key);
  vi.stubEnv("ENVIRONMENT_NAME", "local");
  vi.stubEnv("EVAL_FAKES", "1");
  vi.stubEnv("MODEL_FAKE", undefined);
  const request = globalThis.fetch;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.href !== "https://openrouter.ai/api/v1/chat/completions") throw Error("Only model comparisons allowed");
    return request(input, { ...init, redirect: "error" });
  });
});
afterAll(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it.each(CASES.map((c,i) => [i, c.niche] as const))("case %i %s", async (i) => {
  const t = convexTest(schema, modules);
  // Inputs are the fixed fictional creators above. Keep only their generated
  // creative work for an editor to inspect. Never print model request objects.
  const samples: Record<string,string> = {};
  const call = llm.callModel;
  const spy = vi.spyOn(llm,"callModel").mockImplementation(async (ctx,input) => {
    const out = await call(ctx, input);
    if (out.ok && input.purpose.startsWith("creator_brief")) samples[input.purpose] = out.content;
    return out;
  });
  const r = await t.action(internal.eval.briefBench.compare, { i }).finally(() => spy.mockRestore());
  const data = await t.run(async ctx => ({
    ledger: (await ctx.db.query("costEvents").collect()).map(e => ({
      kind:e.kind, usd:e.costUsd || null, ms:e.latencyMs, ok:e.succeeded,
    })),
    ideas: (await ctx.db.query("ideas").take(1)).length,
    messages: (await ctx.db.query("messages").take(1)).length,
  }));
  console.log("BRIEF_RESULT " + JSON.stringify({ ...r, ...data, samples }));
  expect(data.ideas + data.messages).toBe(0);
  expect(data.ledger.length).toBeLessThanOrEqual(6);
  expect(r.plain.length).toBeGreaterThan(0);
  expect(r.result).not.toBe("unscored");
});
