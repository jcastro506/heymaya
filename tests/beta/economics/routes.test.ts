import { afterEach, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { internal } from "../../../convex/_generated/api";
import type { ActionCtx } from "../../../convex/_generated/server";
import { REGISTRY } from "../../../convex/agent/registry";
import { kindForCost } from "../../../convex/core/budgets";
import { summarizeLatency } from "../../../convex/core/costs";
import { callModel } from "../../../convex/core/llm";
import { accumulator, compactCost } from "../../../convex/core/opsReport";
import { recordWatch } from "../../../convex/integrations/gemini/meter";
import { callOpenRouter } from "../../../convex/integrations/openrouter/client";
import { shotRequest } from "../../../convex/onboarding/subjectPlan";
import schema from "../../../convex/schema";
import { modules } from "../../_modules";
import { seedCreator } from "../../lib/creatorRow";

vi.mock("../../../convex/integrations/openrouter/client", () => ({ callOpenRouter: vi.fn() }));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("prices each model and fallback attempt once, keeps cached tokens inside the prompt and never allocates a shared search to a member", async () => {
  vi.stubEnv("MODEL_FAKE", "0");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network is disabled")));
  const t = convexTest({ schema, modules, transactionLimits: true });
  const ctx = { runQuery: t.query, runMutation: t.mutation } as unknown as ActionCtx;
  const { primary: writer } = REGISTRY.writer;
  const { primary: classifier } = REGISTRY.classifier;
  const marker = "private@example.invalid";
  const ids = [];
  const report = accumulator();
  for (let i = 0; i < 5; i++) {
    const creatorId = await t.run(db => seedCreator(db, "cohort" + i));
    ids.push(creatorId);
    const input = { creatorId, apiKey: "private-key" };
    vi.mocked(callOpenRouter)
      .mockResolvedValueOnce({ ok: true, content: marker, usage: { promptTokens: 900, cachedTokens: 500, completionTokens: 400, costUsd: 0.002 } })
      .mockResolvedValueOnce({ ok: true, content: marker, usage: { promptTokens: 1800, completionTokens: 80, costUsd: 0.0002 } });
    await callModel(ctx, { ...input, model: writer, purpose: "first_shot", ...shotRequest({ subject: marker, camera: "hands", minutes: 3 }) });
    await callModel(ctx, { ...input, model: classifier, purpose: "opportunity_choice", maxTokens: 260, messages: [{ role: "user", content: marker }] });
    const meta = { creatorId, purpose: "watch_finish", started: Date.now(), seconds: 12 };
    await recordWatch(ctx, { ok: false, reason: "503 " + marker }, { ...meta, model: "gemini-3.8-flash" });
    await recordWatch(ctx, { ok: true, text: marker, usage: { promptTokens: 14000, outputTokens: 800, costUsd: 0.0047 } }, { ...meta, model: "gemini-3.1-flash-lite" });
  }
  expect(callOpenRouter).toHaveBeenCalledTimes(10);
  expect(vi.mocked(callOpenRouter).mock.calls.slice(0, 2).map(([q]) => q.maxTokens)).toEqual([3460, 3260]);
  expect(kindForCost("openrouter", "opportunity_choice", "openai/gpt-oss-120b")).toBe("screener");
  expect(kindForCost("openrouter", "first_shot", "z-ai/glm-5.3-flash")).toBe("writer");
  await t.mutation(internal.core.costs.record, {
    vendor: "tavily", resource: "search_basic", purpose: "topic_search", costSource: "tier_table",
    costUsd: 0.008, succeeded: true,
  });
  const rows = await t.run(db => db.db.query("costEvents").collect());
  expect(JSON.stringify(rows)).not.toMatch(/private-key|private@example/);
  const budgets = await t.run(db => db.db.query("budgets").collect());
  expect(budgets).toHaveLength(5);
  for (const row of budgets)
    expect(row).toMatchObject({ watches: 2, screenerTokens: 1880, writerTokens: 1300, marginalCredits: 0, spentUsd: 0.0069 });
  report.add(rows.map(compactCost));
  expect(report.result(false, 10, 1).purposes).toEqual([]);
  const summary = report.result(true, 10, 1);
  expect(summary.budget).toBe("unknown");
  expect(summary.totals).toMatchObject({ events: 21, unpriced: 5, failed: 5, knownUsd: 0.0425, credits: 1 });
  expect(summary.purposes).toMatchObject([
    { purpose: "first_shot", events: 5, promptTokens: 4500, completionTokens: 2000, cachedPromptTokens: 2500, tokens: 6500 },
    { purpose: "opportunity_choice", events: 5, tokens: 9400, reportedUsd: 0.001 },
    { purpose: "topic_search", events: 1, credits: 1, estimatedUsd: 0.008 },
    { purpose: "watch_finish", events: 10, durationSamples: 10, attemptedSeconds: 120, estimatedUsd: 0.0235 },
  ]);
  for (const id of ids) expect(JSON.stringify(summary)).not.toContain(id);
  expect(summary.purposes.reduce((n, b) => n + b.knownUsd, 0)).toBeCloseTo(summary.totals.knownUsd, 12);
  expect(fetch).not.toHaveBeenCalled();
});

it("hides small remainders, private or unexpected labels and adversarial historical failure text", async () => {
  const t = convexTest(schema, modules);
  const report = accumulator();
  const sensitive = "private@example.invalid";
  for (let i = 0; i < 6; i++) {
    const creatorId = await t.run(ctx => seedCreator(ctx, "watch" + i));
    await t.mutation(internal.core.costs.record, {
      creatorId, vendor: "gemini", resource: "gemini-3.8-flash", purpose: "watch_finish",
      mediaSeconds: i === 0 ? undefined : 12, latencyMs: 100, succeeded: true,
    });
  }
  const rows = await t.run(ctx => ctx.db.query("costEvents").collect());
  report.add(rows.map(compactCost));
  expect(report.result(true, 10, 1)).toMatchObject({ breakdowns: true, purposes: [] });
  const extra = { vendor: "gemini" as const, resource: "https://example.invalid/path", purpose: sensitive,
    failureKind: sensitive, succeeded: false, latencyMs: 10 };
  await t.mutation(internal.core.costs.record, extra);
  const last = await t.run(ctx => ctx.db.query("costEvents").order("desc").first());
  expect(last).toMatchObject({ kind: "other", failureKind: "unknown" });
  const historical = { ...last!, kind: sensitive, failureKind: sensitive };
  const latency = summarizeLatency([historical, { ...historical, failureKind: "__proto__" }]);
  expect(latency).toMatchObject([{ purpose: "other", failureKinds: { unknown: 2 } }]);
  expect(JSON.stringify([compactCost(historical), latency])).not.toContain(sensitive);
});

it("publishes only ownerless public views as shared inferred spend", async () => {
  const t = convexTest(schema, modules);
  const ctx = { runMutation: t.mutation } as unknown as ActionCtx;
  await recordWatch(ctx, { ok: true, text: "private", usage: {
    promptTokens: 100, outputTokens: 10, costUsd: 0.001,
  } }, { purpose: "watch_public", model: "gemini-3.8-flash", seconds: 9, started: Date.now() });
  const rows = await t.run(db => db.db.query("costEvents").collect());
  const report = accumulator();
  report.add(rows.map(compactCost));
  expect(report.result(true, 10, 1).purposes).toMatchObject([
    { purpose: "watch_public", events: 1, attemptedSeconds: 9, estimatedUsd: 0.001 },
  ]);
  expect(compactCost({ ...rows[0], cohort: "unassigned" }).purpose).toBe("other");
  expect(await t.run(db => db.db.query("budgets").collect())).toEqual([]);
});
