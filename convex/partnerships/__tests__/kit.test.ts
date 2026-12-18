/**
 * B6: the media kit and the weekly opportunities offer. Categories: fail-closed (non-partner
 * tiers get nothing; the offer is once a week and inside the rails), coherence (known and
 * excluded brands are never offered; the kit's numbers are the rows' numbers), cross-tenant.
 */
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../../schema";
import { api, internal } from "../../_generated/api";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { offerable, offerText, weekKey } from "../kit";

beforeEach(() => { vi.stubEnv("MODEL_FAKE", "1"); vi.stubEnv("OPENROUTER_API_KEY", "fake"); });
afterEach(() => { vi.unstubAllEnvs(); });

const brand = (handle: string, creators = 1) => ({ handle, platform: "tiktok", posts: creators, creators: Array.from({ length: creators }, (_, i) => `c${i}`), lastSeen: 1 });

describe("what gets offered (pure)", () => {
  it("never a brand already in the record or excluded", () => {
    const out = offerable([brand("hoka", 2), brand("gymshark"), brand("gu")], [{ brandDomain: "gymshark.co.uk", brand: "Gymshark" }], ["@GU"]);
    expect(out.map((b) => b.handle)).toEqual(["hoka"]);
  });
  it("the text names only what was seen", () => {
    expect(offerText([brand("hoka", 2)])).toBe("brands that paid creators in your lane this month: @hoka (paid 2 creators you'd know). want me to look into them? i'll check what they actually pay for and how to get in.");
  });
  it("a week is Monday to Sunday on their clock", () => {
    expect(weekKey(Date.UTC(2026, 8, 24, 12), "UTC")).toBe("2026-09-21"); // Thursday → Monday 21st
    expect(weekKey(Date.UTC(2026, 8, 21, 2), "America/Los_Angeles")).toBe("2026-09-14"); // still Sunday the 20th in LA
  });
});

async function setup(tier: "solo" | "partner") {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const a = await seedCreator(ctx, "a", { clerkUserId: "user_a", timezone: "UTC", quietHours: { start: "23:59", end: "00:00" }, channel: { paired: true }, plan: { status: "active", founding: false, tier } });
    const b = await seedCreator(ctx, "b", { clerkUserId: "user_b", channel: { paired: true }, plan: { status: "active", founding: false, tier: "partner" } });
    await ctx.db.insert("trackedAccounts", { creatorId: a, platform: "tiktok", handle: "runnerjane", status: "active", addedBy: "creator", baselineN: 12, createdAt: Date.now() } as never);
    await ctx.db.insert("observations", { platform: "tiktok", postId: "p1", authorHandle: "runnerjane", url: "https://www.tiktok.com/x", createTime: Date.now(), sampledAt: Date.now(), ageHours: 5, views: 1000, likes: 1, comments: 1, shares: 1, keywords: [], source: "account.posts", paidPromotion: true, mentions: ["hoka"] });
    for (let i = 0; i < 6; i++) await ctx.db.insert("ownPosts", { creatorId: a, platform: "tiktok", postId: `o${i}`, url: `https://www.tiktok.com/@tt_a/video/${i}`, createTime: Date.now() - (3 + i) * 86_400_000, contentType: "video", caption: i < 2 ? `run ${i} in my @Hoka clifton @TT_a` : `run ${i}`, hashtags: [], metrics: { views: 1000 * (i + 1), likes: 1, comments: 1, shares: 1 }, metricsAsOf: Date.now(), source: "scrape" });
    await ctx.db.insert("followerSnapshots", { creatorId: a, platform: "tiktok", accountId: "public:tiktok:tt_a", day: new Date().toISOString().slice(0,10), followers: 12345, at: Date.now() });
    return { a, b };
  });
  return { t, ...ids };
}

describe("the weekly offer", () => {
  it("partner tier: a candidate for the daily pick naming the lane's brand, once a week, never a text on its own (2026-10-12)", async () => {
    const s = await setup("partner");
    expect(await s.t.action(internal.partnerships.kit.offerOne, { creatorId: s.a })).toMatchObject({ reason: "noticed for the daily pick" });
    expect(await s.t.action(internal.partnerships.kit.offerOne, { creatorId: s.a })).toMatchObject({ reason: "already scouted this week" });
    const c = (await s.t.run((ctx) => ctx.db.get(s.a)))!;
    const deal = c.noticed!.find((n) => n.kind === "deal")!;
    expect(deal.summary).toContain("hoka");
    expect((await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((m) => m.direction === "out"), "not a text on its own").toHaveLength(0);
    // B: nothing to offer, and nothing of A's lane leaks.
    expect((await s.t.action(internal.partnerships.kit.offerOne, { creatorId: s.b })).reason).toMatch(/no brands|no lane keywords/);
    expect((await s.t.run((ctx) => ctx.db.get(s.b)))!.noticed ?? []).toHaveLength(0);
  });
  it("fails closed below the partner tier", async () => {
    const s = await setup("solo");
    expect(await s.t.action(internal.partnerships.kit.offerOne, { creatorId: s.a })).toMatchObject({ sent: false, reason: "partnerships not on their plan" });
  });
});

describe("the media kit", () => {
  it("is their rows: followers, normal, best posts; unknowns are null, never zero", async () => {
    const s = await setup("partner");
    const k = (await s.t.query(internal.partnerships.kit.mediaKit, { creatorId: s.a }))!;
    const tt = k.platforms.find((p) => p.platform === "tiktok")!;
    expect(tt.followers).toBe(12345);
    expect(tt.normalViews).toBeGreaterThan(0);
    expect(tt.best[0].views).toBe(6000);
    const kb = (await s.t.query(internal.partnerships.kit.mediaKit, { creatorId: s.b }))!;
    expect(kb.platforms.every((p) => p.followers === null && p.normalViews === null)).toBe(true);
  });
});

describe("signal 2 and one nudge a day", () => {
  it("the kit lists accounts they tagged themselves, never their own handle", async () => {
    const s = await setup("partner");
    const k = (await s.t.query(internal.partnerships.kit.mediaKit, { creatorId: s.a }))!;
    expect(k.taggedByThem).toEqual([{ handle: "hoka", posts: 2, example: expect.stringContaining("tiktok.com") }]);
  });
  it("after a partnerships text today, the follow-up pass waits for tomorrow", async () => {
    const s = await setup("partner");
    expect(await s.t.query(internal.partnerships.delivery.nudgedToday, { creatorId: s.a })).toBe(false);
    await s.t.run((ctx) => ctx.db.insert("messages", { creatorId: s.a, direction: "out", surface: "imessage", kind: "deal", body: "brands that could pay you", proactive: true, dedupeKey: "pick:x", ts: Date.now() } as never));
    expect(await s.t.query(internal.partnerships.delivery.nudgedToday, { creatorId: s.a }), "the editor's deal text counts").toBe(true);
    expect(await s.t.query(internal.partnerships.delivery.nudgedToday, { creatorId: s.b })).toBe(false);
  });
});

describe("the public media-kit page", () => {
  it("public numbers only; never rates, preferences, email or who they tag", async () => {
    const s = await setup("partner");
    await s.t.run(async (ctx) => { await ctx.db.insert("partnershipProfiles", { creatorId: s.a, data: { minimumRate: "$400", excludedBrands: ["secretbrand"] }, updatedAt: Date.now() } as never); });
    const { url } = await s.t.mutation(internal.partnerships.kitPage.kitLinkFor, { creatorId: s.a, on: true });
    const slug = url!.split("/k/")[1];
    const kit = await s.t.query(api.partnerships.kitPage.publicKit, { slug });
    expect(kit?.platforms[0]).toMatchObject({ platform: "tiktok", followers: 12345 });
    const text = JSON.stringify(kit);
    for (const secret of ["$400", "secretbrand", "@eval", "hoka", "prefs", "minimumRate"]) expect(text).not.toContain(secret);
    // turning it on again keeps the same link
    expect((await s.t.mutation(internal.partnerships.kitPage.kitLinkFor, { creatorId: s.a, on: true })).url).toBe(url);
  });
  it("off kills the old link at once; a guessed or malformed slug gets nothing; B's link is B's", async () => {
    const s = await setup("partner");
    const a = (await s.t.mutation(internal.partnerships.kitPage.kitLinkFor, { creatorId: s.a, on: true })).url!.split("/k/")[1];
    const b = (await s.t.mutation(internal.partnerships.kitPage.kitLinkFor, { creatorId: s.b, on: true })).url!.split("/k/")[1];
    expect(a).not.toBe(b);
    expect((await s.t.query(api.partnerships.kitPage.publicKit, { slug: b }))?.name).toBe("tt_b");
    await s.t.mutation(internal.partnerships.kitPage.kitLinkFor, { creatorId: s.a, on: false });
    expect(await s.t.query(api.partnerships.kitPage.publicKit, { slug: a })).toBeNull();
    for (const bad of ["", "x", "../../etc", "A".repeat(500), "' OR 1=1"]) expect(await s.t.query(api.partnerships.kitPage.publicKit, { slug: bad })).toBeNull();
  });
});

describe("she grows with them (2026-10-12)", () => {
  it("her read is saved each week and handed back next time, with the numbers she read it at", async () => {
    const s = await setup("partner");
    await s.t.action(internal.partnerships.kit.offerOne, { creatorId: s.a });
    const c = (await s.t.run((ctx) => ctx.db.get(s.a)))!;
    expect(c.dealStage).toMatchObject({ stage: "small but engaged", followers: 12345 });
    const i = await s.t.query(internal.partnerships.dealScout.inputs, { creatorId: s.a });
    expect(i?.lastStage).toMatchObject({ stage: "small but engaged", followers: 12345 });
  });
});
