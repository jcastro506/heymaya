import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { internal } from "../../_generated/api";
import schema from "../../schema";

const probe = internal.eval.criticSpeed;
const quality = internal.eval.suggestQuality;
const provider = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv("ENVIRONMENT_NAME", "local");
  vi.stubEnv("EVAL_FAKES", "1");
  vi.stubEnv("MODEL_FAKE", "0");
  vi.stubEnv("CONVEX_CLOUD_URL", "http://localhost:3210");
  vi.stubEnv("CONVEX_SITE_URL", "http://localhost:3211");
  vi.stubEnv("OPENROUTER_API_KEY", "test-only");
  vi.stubGlobal("fetch", provider.mockReset().mockRejectedValue(new Error("Network disabled")));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function fixture() {
  const t = convexTest(schema, modules);
  const seed = (name: string, overrides = {}) => t.run(async ctx => {
    const creatorId = await seedCreator(ctx, name, overrides);
    const row = { creatorId, surface: "telegram" as const };
    await ctx.db.insert("messages", { ...row, direction: "in", body: name, ts: 100 });
    await ctx.db.insert("messages", { ...row, direction: "out", kind: "reply", body: name + " reply", ts: 101 });
    return creatorId;
  });
  const member = await seed("private-member");
  const isolated = await seed("synthetic", { clerkUserId: "eval:critic:test" });
  return { t, seed, member, isolated };
}

it("uses only an explicitly selected offline fixture, even with other conversations in the database", async () => {
  const { t, member, isolated } = await fixture();
  expect(await t.query(probe.samples, { n: 5 })).toEqual([]);
  expect(await t.action(probe.run, {})).toEqual([]);
  expect(await t.query(probe.samples, { n: 5, creatorId: member })).toEqual([]);
  expect(await t.query(probe.samples, { n: 5, creatorId: isolated })).toEqual([
    { theirs: "synthetic", reply: "synthetic reply" },
  ]);
  provider.mockImplementation(async () =>
    Response.json({ choices: [{ message: { content: '{"pass":true}' } }] }));
  const results = await t.action(probe.run, { creatorId: isolated, models: ["fixture"] });
  expect(results).toHaveLength(3);
  expect(provider).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(provider.mock.calls)).not.toContain("private-member");
});

it("blocks customer, paired, contactable and pilot subjects from all manual context probes", async () => {
  const { t, member, seed } = await fixture();
  for (const creatorId of [
    member,
    await seed("paired", { clerkUserId: "eval:paired", channel: { paired: true } }),
    await seed("phone", { clerkUserId: "eval:phone", phone: "+15550100001" }),
    await seed("chat", { clerkUserId: "eval-run:chat", channel: { paired: false, chatId: "contact" } }),
    await seed("pilot", { clerkUserId: "eval:pilot", beta: { slot: 1, joinedAt: 1, adultConfirmedAt: 1 } }),
  ]) {
    expect(await t.action(probe.run, { creatorId })).toEqual([]);
    expect(await t.action(probe.cacheCheck, { creatorId })).toEqual([]);
    expect(await t.action(probe.replay, { creatorId, cases: [{ id: "x", theirs: "x", reply: "x" }] })).toEqual([]);
    await expect(t.action(internal.eval.run.scout, { creatorId })).rejects.toThrow(/isolated scout/);
    await expect(t.action(quality.firstPass, { creatorId })).rejects.toThrow(/isolated quality/);
    await expect(t.action(quality.audit, { creatorId, label: "x" })).rejects.toThrow(/isolated quality/);
  }
  const rows = await t.query(internal.eval.run.recentOutbound, { since: 0 });
  expect(rows.map(r => r.text)).toEqual(["synthetic reply"]);
  expect(provider).not.toHaveBeenCalled();
});

it("cannot bypass fake-model mode with direct requests even on an isolated subject", async () => {
  const { t, isolated: creatorId } = await fixture();
  vi.stubEnv("MODEL_FAKE", "1");
  expect(await t.action(probe.run, { creatorId })).toEqual([]);
  expect(await t.action(probe.classifier, {})).toEqual([]);
  expect(await t.action(probe.cacheCheck, { creatorId })).toEqual([]);
  expect(await t.action(probe.replay, { creatorId, cases: [{ id: "x", theirs: "x", reply: "x" }] })).toEqual([]);
  expect(provider).not.toHaveBeenCalled();
});

it.each([
  ["ENVIRONMENT_NAME", "staging"],
  ["ENVIRONMENT_NAME", "production"],
  ["ENVIRONMENT_NAME", ""],
  ["EVAL_FAKES", "0"],
  ["CONVEX_CLOUD_URL", "https://precise-canary-781.convex.cloud"],
  ["CONVEX_SITE_URL", "https://resilient-mandrill-621.convex.site"],
])("blocks the benchmark on a shared or unconfigured deployment %s=%s", async (key, value) => {
  vi.stubEnv(key, value);
  const { t, isolated: creatorId } = await fixture();
  expect(await t.query(probe.samples, { creatorId, n: 1 })).toEqual([]);
  expect(await t.action(probe.run, { creatorId })).toEqual([]);
  expect(await t.action(probe.classifier, {})).toEqual([]);
  expect(await t.action(probe.models, { match: "." })).toEqual([]);
  expect(await t.query(internal.eval.run.recentOutbound, { since: 0 })).toEqual([]);
  expect(provider).not.toHaveBeenCalled();
});
