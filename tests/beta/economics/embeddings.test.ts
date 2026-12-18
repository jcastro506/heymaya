import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { internal } from "../../../convex/_generated/api";
import schema from "../../../convex/schema";
import { unpriced } from "../../../convex/core/costs";
import { modules } from "../../_modules";
import { seedCreator } from "../../lib/creatorRow";

const model = "gemini-embedding-2";
const marker = "fixture-secret@example.invalid";
const embed = internal.core.embeddings.embedTexts;
const vector = { values: [1, 2, 3] };
const provider = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv("GEMINI_API_KEY", "fixture-key");
  vi.stubEnv("GOOGLE_API_KEY", "");
  vi.stubGlobal("fetch", provider.mockReset().mockRejectedValue(new Error(marker)));
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  const logs = JSON.stringify([vi.mocked(console.error).mock.calls, vi.mocked(console.warn).mock.calls]);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  expect(logs).not.toMatch(/fixture-secret|fixture-key|provider-private/);
});
async function fixture() {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const creatorId = await t.run(ctx => seedCreator(ctx, "embed"));
  const rows = () => t.run(ctx => ctx.db.query("costEvents").collect());
  const budgets = () => t.run(ctx => ctx.db.query("budgets").collect());
  return { t, creatorId, rows, budgets };
}

describe("embedding privacy and cost at the provider boundary", () => {
  it("charges index and recall to their own creators and avoids charging twice for an unchanged stored note", async () => {
    const { t, creatorId, rows } = await fixture();
    const other = await t.run(ctx => seedCreator(ctx, "another"));
    await t.run(ctx => ctx.db.patch(creatorId, { notes: [{ id: "note", text: marker, kind: "fact", at: Date.now() }] }));
    const stored = { creatorId, kind: "note" as const, refId: "note", text: marker };
    const mock = () => Response.json({ embeddings: [{ values: Array(768).fill(1) }], usageMetadata: { promptTokenCount: 5 } });
    provider.mockResolvedValueOnce(mock()).mockResolvedValueOnce(mock());
    expect(await t.action(internal.agent.memory.index, stored)).toMatchObject({ embedded: true });
    expect(await t.action(internal.agent.memory.index, stored)).toMatchObject({ embedded: true });
    expect(await t.action(internal.agent.memory.recall, { creatorId: other, query: marker })).toEqual([]);
    expect(provider).toHaveBeenCalledTimes(2);
    const costs = await rows();
    expect(costs.map(c => c.creatorId)).toEqual([creatorId, other]);
    expect(JSON.stringify(costs)).not.toContain(marker);
  });

  it("charges one synchronous batch for 50 items and one for the tail, without counting them as generations", async () => {
    const { t, creatorId, rows, budgets } = await fixture();
    provider
      .mockResolvedValueOnce(Response.json({ embeddings: Array(50).fill(vector), usageMetadata: { promptTokenCount: 86 } }))
      .mockResolvedValueOnce(Response.json({ embeddings: [vector], usageMetadata: { promptTokenCount: 1 } }));
    const texts = Array.from({ length: 51 }, (_, i) => marker + i);
    const result = await t.action(embed, { creatorId, texts });
    expect(result).toEqual({ vectors: texts.map(text => ({ text, ...vector })), failed: 0 });
    expect(provider).toHaveBeenCalledTimes(2);
    expect(provider.mock.calls.map(([, init]) => JSON.parse(init!.body as string).requests.length)).toEqual([50, 1]);
    const costs = await rows();
    expect(costs).toHaveLength(2);
    expect(costs[0]).toMatchObject({ creatorId, kind: "embed_batch:" + model, succeeded: true, units: 86, costSource: "endpoint_table" });
    expect(costs[1]).toMatchObject({ promptTokens: 1, units: 1 });
    expect(costs[1].costUsd).toBeCloseTo(0.0000002, 12);
    expect(JSON.stringify(costs)).not.toContain(marker);
    const [budget] = await budgets();
    expect(budget).toMatchObject({ writerTokens: 0, screenerTokens: 0, watches: 0 });
    expect(budget.spentUsd).toBeCloseTo(87 * 0.20 / 1e6, 12);
  });

  it("records the partially billed batch, the 429 and the successful retry exactly once each", async () => {
    const { t, creatorId, rows, budgets } = await fixture();
    provider
      .mockResolvedValueOnce(Response.json({ embeddings: [vector], usageMetadata: { promptTokenCount: 16 } }))
      .mockResolvedValueOnce(new Response("provider-private " + marker, { status: 429 }))
      .mockResolvedValueOnce(Response.json({ embedding: vector, usageMetadata: { promptTokenCount: 7 } }));
    const texts = ["first", marker];
    expect(await t.action(embed, { creatorId, texts })).toEqual({ vectors: texts.map(text => ({ text, ...vector })), failed: 0 });
    expect(provider).toHaveBeenCalledTimes(3);
    const costs = await rows();
    expect(costs.map(c => [c.kind.split(":")[0], c.failureKind, unpriced(c)])).toEqual([
      ["embed_batch", "incomplete", false], ["embed_single", "http", true], ["embed_single", undefined, false],
    ]);
    expect((await budgets())[0].spentUsd).toBeCloseTo(23 * 0.20 / 1e6, 12);
    expect(JSON.stringify(costs)).not.toContain(marker);
  });

  it("withholds texts, credential-bearing errors, malformed payloads and untrusted counts", async () => {
    const { t, creatorId, rows } = await fixture();
    provider
      .mockRejectedValueOnce(new Error("provider-private " + marker + "?key=fixture-key"))
      .mockResolvedValueOnce(new Response("provider-private " + marker, { status: 400 }))
      .mockResolvedValueOnce(new Response("provider-private " + marker))
      .mockResolvedValueOnce(Response.json({ embedding: vector, usageMetadata: { promptTokenCount: -10 } }))
      .mockResolvedValueOnce(Response.json({ embedding: vector }));
    expect((await t.action(embed, { creatorId, texts: [marker, marker + "2", "3", "4"] })).failed).toBe(2);
    const costs = await rows();
    expect(costs).toHaveLength(5);
    expect(costs.every(c => unpriced(c) && c.creatorId === creatorId && !c.promptTokens)).toBe(true);
    expect(JSON.stringify(costs)).not.toMatch(/fixture-secret|fixture-key|provider-private/);
  });

  it("never sends private text without a creator to authorize it", async () => {
    const { t, rows, budgets } = await fixture();
    expect(await t.action(embed, { texts: [marker] })).toEqual({ vectors: [], failed: 1 });
    expect(provider).not.toHaveBeenCalled();
    expect(await rows()).toEqual([]);
    expect(await budgets()).toEqual([]);
  });

  it("records no charge when no requests were issued", async () => {
    const { t, creatorId, rows } = await fixture();
    vi.stubEnv("GEMINI_API_KEY", "");
    expect(await t.action(embed, { creatorId, texts: [marker] })).toEqual({ vectors: [], failed: 1 });
    expect(provider).not.toHaveBeenCalled();
    expect(await rows()).toEqual([]);
  });
});
