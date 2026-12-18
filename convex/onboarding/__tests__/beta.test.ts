import { convexTest } from "convex-test";
import { describe, expect, it, vi, afterEach } from "vitest";
import { modules } from "../../../tests/_modules";
import { api, internal } from "../../_generated/api";
import schema from "../../schema";
import { emailSendEnabled } from "../../partnerships/providerConfig";
import { firstShoot, cleanSubject } from "../starter";
import { callModel } from "../../core/llm";

vi.mock("../../core/llm", async (orig) => ({ ...(await orig<typeof import("../../core/llm")>()), callModel: vi.fn() }));
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); vi.resetAllMocks(); });

const start = api.onboarding.start;
const ops = internal.onboarding.beta;
const redeem = api.onboarding.beta.redeem;
const brief = { subject: "my desk", format: "change", camera: "hands", minutes: 10 } as const;
async function account(t: ReturnType<typeof convexTest>, subject: string) {
  const user = t.withIdentity({ subject, email: subject + "@test.invalid" });
  await user.mutation(start.ensureCreator, { timezone: "America/New_York" });
  await user.mutation(start.setName, { firstName: "Jess" });
  return user;
}

describe("private invitation and first shoot", () => {
  it("starts an unconfigured staging deployment paused and keeps the paid path closed for a new account", async () => {
    vi.stubEnv("ENVIRONMENT_NAME", "staging");
    const t = convexTest(schema, modules);
    const newcomer = await account(t, "first-release");
    expect(await newcomer.query(start.progress, {})).toMatchObject({ enrollment: "closed", beta: false });
    expect(await t.action(ops.issue, {})).toBeNull();
    expect((await newcomer.mutation(api.core.pairing.createPairingLink, {})).ok).toBe(false);
    expect((await newcomer.action(api.billing.checkout.createCheckout, { tier: "solo", interval: "monthly" })).ok).toBe(false);
    await t.mutation(ops.configure, { mode: "open" });
    const pass = await t.action(ops.issue, {});
    expect((await newcomer.mutation(redeem, { code: pass!.code, adult: true, aiConsent: true })).ok).toBe(true);
    await t.mutation(ops.configure, { mode: "closed" });
    expect(await newcomer.query(start.progress, {})).toMatchObject({ enrollment: "closed", beta: true, planStatus: "comped" });
  });

  it("leaves existing deployment selection unchanged outside staging", async () => {
    vi.stubEnv("ENVIRONMENT_NAME", "production");
    const t = convexTest(schema, modules);
    const visitor = await account(t, "existing-site");
    expect(await visitor.query(start.progress, {})).toMatchObject({ enrollment: "off" });
    await t.mutation(ops.configure, {mode:"closed"});
    expect(await visitor.query(start.progress, {})).toMatchObject({ enrollment: "closed" });
  });
  it("starts disabled, denies invalid, unconfirmed and reused passes, closes without charging or disrupting members", async () => {
    const t = convexTest(schema, modules);
    const a = await account(t, "a"), b = await account(t, "b");
    expect(await t.action(ops.issue, {})).toBeNull();
    await t.mutation(ops.configure, { mode: "open" });
    const invite = await t.action(ops.issue, {});
    expect(invite?.slot).toEqual(1);
    const pass = { code: invite!.code, adult: true, aiConsent: true };
    expect((await t.mutation(redeem, pass)).ok).toBe(false);
    expect((await a.mutation(redeem, { ...pass, adult: false })).ok).toBe(false);
    expect((await a.mutation(redeem, { code: pass.code, adult: true })).error).toMatch(/still unused/);
    expect((await a.mutation(redeem, { ...pass, aiConsent: false })).ok).toBe(false);
    expect(await t.run(async ctx => Boolean((await ctx.db.query("betaInvites").first())?.digest))).toBe(true);
    expect((await a.mutation(redeem, { ...pass, code: "junk" })).ok).toBe(false);
    const pending = await t.run(async ctx => (await ctx.db.query("creators").filter(q=>q.eq(q.field("clerkUserId"),"a")).first())!._id);
    expect(await t.query(internal.core.aiConsent.mayUse,{creatorId:pending})).toBe(false);
    expect((await a.mutation(api.core.pairing.createPairingLink, {})).ok).toBe(false);
    expect((await a.mutation(start.start, { handles: { tiktok: "uninvited" } })).ok).toBe(false);
    expect((await a.mutation(api.onboarding.starter.create, brief)).ok).toBe(false);
    expect((await a.action(api.billing.checkout.createCheckout, { tier: "solo", interval: "monthly" })).ok).toBe(false);
    expect((await a.mutation(redeem, pass)).ok).toBe(true);
    expect((await a.mutation(redeem, pass)).ok).toBe(true);
    expect((await b.mutation(redeem, pass)).ok).toBe(false);
    expect((await a.query(start.progress, {}))).toMatchObject({ planStatus: "comped", beta: true, tier: "partner" });
    expect(await a.query(api.ui.plans, {})).toMatchObject({ current: { beta: true, subscribed: false, partnershipsOpen: true }, tiers: [] });
    expect(await a.query(api.ui.settings, {})).toMatchObject({ tierLabel: "Maya", beta: true, paused: false, attentionPace: "few" });
    expect(await a.query(api.ui.kit, {})).toMatchObject({ link: null });
    expect(await b.query(api.ui.kit, {})).toBeNull();
    const invited = await t.run(async ctx => (await ctx.db.query("creators").collect()).find(c => c.beta)!);
    expect(emailSendEnabled(invited, { PARTNERSHIP_EMAIL_SEND_ENABLED: "true" })).toBe(false);
    expect((await t.query(internal.partnerships.kit.offerInputs, { creatorId: invited._id }))?.open).toBe(false);
    expect((await a.action(api.billing.checkout.openPortal, {})).ok).toBe(false);
    expect((await b.query(start.progress, {}))).toMatchObject({ planStatus: "onboarding", beta: false });
    const other = await t.action(ops.issue, {});
    await t.mutation(ops.configure, { mode: "closed" });
    expect((await b.mutation(redeem, { ...pass, code: other!.code })).ok).toBe(false);
    expect((await a.action(api.billing.checkout.changePlan, { tier: "partner" })).ok).toBe(false);
    expect((await a.mutation(api.onboarding.starter.create, brief)).ok).toBe(true);
    expect(await t.mutation(ops.revoke, { slot: 1 })).toBe(false);
  });

  it("recycles only unused seats, limits guessing and rejects a 51st seat", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(ops.configure, { mode: "open" });
    const a = await account(t, "revoked");
    const r = await t.action(ops.issue, {});
    expect(await t.mutation(ops.revoke, { slot: r!.slot })).toBe(true);
    const expired = await t.action(ops.issue, { days: 1 });
    expect(expired?.slot).toBe(r?.slot);
    await t.run(async ctx => { const row = await ctx.db.query("betaInvites").first(); await ctx.db.patch(row!._id, { expiresAt: Date.now() - 1 }); });
    for (const code of [r!.code, expired!.code]) expect((await a.mutation(redeem, { code, adult: true, aiConsent: true })).ok).toBe(false);
    for (let i = 0; i < 6; i++) await a.mutation(redeem, { code: "", adult: true, aiConsent: true });
    const valid = await t.action(ops.issue, {});
    expect((await a.mutation(redeem, { code: valid!.code, adult: true, aiConsent: true })).error).toMatch(/15 minutes/);
    for (let i = 2; i <= 50; i++) expect((await t.action(ops.issue, {}))?.slot).toBe(i);
    expect(await t.action(ops.issue, {})).toBeNull();
    const rows = await t.run(ctx => ctx.db.query("betaInvites").collect());
    expect(rows).toHaveLength(50);
    expect(JSON.stringify(rows)).not.toContain(valid!.code.replaceAll("-", "").toLowerCase());
  });

  it("persists one brief through a retry and real pairing mutations, even when the greeting model is down", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-15T17:30:00Z"));
    vi.stubEnv("LINQ_LINE_NUMBER", "+12025550199");
    const t = convexTest(schema, modules);
    await t.mutation(ops.configure, { mode: "open" });
    const a = await account(t, "beginner");
    const b = await account(t, "someoneelse");
    await a.mutation(redeem, { code: (await t.action(ops.issue, {}))!.code, adult: true, aiConsent: true });
    const first = await a.mutation(api.onboarding.starter.create, brief);
    expect(first.ok).toBe(true);
    expect(await a.mutation(api.onboarding.starter.create, brief)).toEqual(first);
    expect((await b.query(api.ui.ideas, {}))).toHaveLength(0);
    expect((await a.query(api.ui.ideas, {}))).toHaveLength(1);
    expect(await a.query(start.progress, {})).toMatchObject({ posts: 0, starter: true, firstShot: expect.stringContaining("your desk") });
    expect(await a.query(start.reading, {})).toBeNull();
    const link = await a.mutation(api.core.pairing.createPairingLink, {});
    expect(link.ok).toBe(true);
    const claim = await t.mutation(internal.core.pairing.claimPairingByPhone, { token: link.token, phone: "+12025550111" });
    expect(claim.paired).toBe(true);
    const creatorId = claim.creatorId!;
    vi.mocked(callModel).mockRejectedValue(new Error("offline"));
    await t.action(internal.onboarding.hello.send, { creatorId });
    await t.action(internal.onboarding.hello.send, { creatorId });
    const messages = await t.run(ctx => ctx.db.query("messages").collect());
    expect(messages).toHaveLength(1);
    expect(messages[0].body).toContain("your desk");
    expect(messages[0].body).not.toMatch(/watching your posts|connect your TikTok/i);
    expect((await t.run(ctx => ctx.db.query("jobs").collect())).map(j => j.kind)).not.toContain("first_read");
    expect(await a.query(start.progress, {})).toMatchObject({ paired: true, starter: true });
  });

  it("does not invent social proof or require speech for hands-only shoots", () => {
    for (const format of ["change", "routine", "pick"] as const) {
      const plan = firstShoot(format, "my brushes", "hands");
      expect(plan.hook).toContain("my brushes");
      expect(plan.shots).toHaveLength(3);
      expect(plan.presentation).toContain("No talking");
      expect(plan.why).not.toMatch(/views|followers|best post/i);
    }
    for (const input of [" ", "https://example.com", "5557779988", "one\n---\ntwo", "<test>", "a".repeat(66)]) expect(cleanSubject(input)).toBeNull();
  });
});
