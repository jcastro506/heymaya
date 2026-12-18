/**
 * Sprint 4e, the rows: connected numbers land on the right own-post, preserve public
 * observations separately, carry a reach multiple once there is a normal, and never
 * double-write a follower day. The join is by native id then by platform URL, because the
 * scraped Instagram id is the numeric pk while Zernio hands us the shortcode.
 */
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import schema from "../../schema";
import { internal } from "../../_generated/api";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { writeConnected, matchOwnPost, normalReach, cursorExpired } from "../sync";
import type { Connected } from "../analytics";

// Pure row-writer tests include retired Instagram shapes. Authorization on the
// registered mutation is tested separately against a current TikTok grant.
async function observed(t:ReturnType<typeof convexTest>, row:Omit<Parameters<typeof writeConnected>[1],"accountId">) {
  const result=await t.run(ctx=>writeConnected(ctx,{...row,accountId:"fixture"}));
  if (!result) throw new Error("Expected a complete observation");
  return result;
}
const NOW = Date.UTC(2026, 8, 5, 12, 0);
const conn = (over: Partial<Connected> = {}): Connected => ({ platform: "tiktok", postId: "7670709537535544590", url: "https://www.tiktok.com/@kevin.castro9996/video/7670709537535544590?utm_campaign=x", publishedAt: NOW - 86_400_000, asOf: NOW, syncStatus: "synced", views: 107, likes: 1, comments: 0, shares: 1, saves: 0, impressions: null, reach: null, clicks: 0, follows: null, avgWatchMs: null, totalWatchMs: null, skipRatePct: null, durationSec: null, completionRate: null, profileViews: null, viewSources: null, viewerTypes: null, viewerCountries: null, ...over });

describe("the join", () => {
  const rows = [
    { platform: "tiktok", postId: "7670709537535544590", url: "https://www.tiktok.com/@kevin.castro9996/video/7670709537535544590" },
    { platform: "instagram", postId: "3712345678901234567", url: "https://www.instagram.com/p/DbrZ8lIlxma/" },
  ];
  it("matches tiktok by native id and instagram by the url's shortcode, ignoring query strings", () => {
    expect(matchOwnPost(rows, conn())?.postId).toBe("7670709537535544590");
    const ig = conn({ platform: "instagram", postId: "DbrZ8lIlxma", url: "https://www.instagram.com/p/DbrZ8lIlxma/?igsh=abc" });
    expect(matchOwnPost(rows, ig)?.postId, "scraped pk vs Zernio shortcode still joins").toBe("3712345678901234567");
    expect(matchOwnPost(rows, conn({ postId: "999", url: "https://www.tiktok.com/@x/video/999" }))).toBeNull();
    expect(matchOwnPost(rows, conn({ platform: "instagram" })), "never across platforms").toBeNull();
  });
  it("their normal reach needs three posts with reach, and is the median", () => {
    expect(normalReach([{ connected: { reach: 100 } }, { connected: { reach: 900 } }])).toBeNull();
    expect(normalReach([{ connected: { reach: 100 } }, { connected: { reach: 500 } }, { connected: { reach: 900 } }, { connected: { reach: null } }])).toBe(500);
  });
});

describe("upsert", () => {
  async function seeded() {
    const t = convexTest(schema, modules);
    const creatorId = await t.run((ctx) => seedCreator(ctx, "a", { channel: { paired: true } }));
    const ownPostId = await t.run((ctx) => ctx.db.insert("ownPosts", { creatorId, platform: "tiktok", postId: "7670709537535544590", url: "https://www.tiktok.com/@kevin.castro9996/video/7670709537535544590", createTime: NOW - 86_400_000, contentType: "video", caption: "scraped caption", hashtags: [], metrics: { views: 90, likes: 1, comments: 0, shares: 0 }, metricsAsOf: NOW - 3_600_000, source: "scrape" } as never));
    return { t, creatorId, ownPostId };
  }

  it("lands on the scraped row without replacing a real public reading", async () => {
    const { t, creatorId, ownPostId } = await seeded();
    const r = await observed(t, { creatorId, connected: conn(), caption: "ignored on match" });
    expect(r.created).toBe(false);
    expect(r.ownPostId).toBe(ownPostId);
    const row = await t.run((ctx) => ctx.db.get(ownPostId));
    expect(row!.connected?.views).toBe(107);
    expect(row!.connected?.reach, "null, not zero").toBeNull();
    expect(row!.metrics.views, "a public reading stays independent of the owner value").toBe(90);
    expect(row!.source).toBe("scrape");
    expect(row!.caption, "scraped caption kept").toBe("scraped caption");
  });

  it("does not overwrite public counters with a stale connected read", async () => {
    const { t, creatorId, ownPostId } = await seeded();
    await observed(t, { creatorId, connected: conn({ asOf: NOW - 7_200_000, views: 5 }) });
    const row = await t.run((ctx) => ctx.db.get(ownPostId));
    expect(row!.metrics.views).toBe(90);
    expect(row!.connected?.views, "but the connected block still records what Zernio said").toBe(5);
  });

  it("creates the own-post when scraping never saw it, with hashtags from the caption", async () => {
    const { t, creatorId } = await seeded();
    const r = await observed(t, { creatorId, connected: conn({ platform: "instagram", postId: "DbrZ8lIlxma", url: "https://www.instagram.com/p/DbrZ8lIlxma/", views: 3, reach: 3, impressions: 3 }), caption: "third pipeline test #running #brisbane" });
    expect(r.created).toBe(true);
    const row = await t.run((ctx) => ctx.db.get(r.ownPostId));
    expect(row!.source).toBe("zernio");
    expect(row!.hashtags).toEqual(["running", "brisbane"]);
    expect(row!.connected?.reach).toBe(3);
  });

  it("writes a reach multiple once three other posts have reach", async () => {
    const { t, creatorId } = await seeded();
    for (const [i, reach] of [1000, 2000, 3000].entries()) {
      await observed(t, { creatorId, connected: conn({ platform: "instagram", postId: `P${i}`, url: `https://www.instagram.com/p/P${i}/`, views: reach, reach, impressions: reach }) });
    }
    const r = await observed(t, { creatorId, connected: conn({ platform: "instagram", postId: "PX", url: "https://www.instagram.com/p/PX/", views: 8000, reach: 6000, impressions: 8000 }) });
    expect((await t.run((ctx) => ctx.db.get(r.ownPostId)))!.reachMultiple).toBe(3);
  });

  it("cross-tenant: a row never lands on another creator's post", async () => {
    const { t } = await seeded();
    const other = await t.run((ctx) => seedCreator(ctx, "b", {}));
    const r = await observed(t, { creatorId: other, connected: conn() });
    expect(r.created, "same native id, different creator: a new row, not theirs").toBe(true);
  });
});

describe("cursor and snapshots", () => {
  it("the delta cursor is a row, and a follower day is written once per account", async () => {
    const t = convexTest(schema, modules);
    expect(await t.query(internal.connections.sync.cursor, { key: "k" })).toBeNull();
    await t.mutation(internal.connections.sync.setCursor, { key: "k", value: "v1.abc" });
    await t.mutation(internal.connections.sync.setCursor, { key: "k", value: "v1.def" });
    expect(await t.query(internal.connections.sync.cursor, { key: "k" })).toBe("v1.def");
    const creatorId = await t.run((ctx) => seedCreator(ctx, "a", {}));
    await t.run(ctx=>ctx.db.insert("connections",{creatorId,provider:"zernio",status:"connected",updatedAt:NOW,zernioAccounts:[{platform:"tiktok",username:"tt_a",accountId:"acc",canFetchAnalytics:true,needsReconnect:false}]}));
    await t.mutation(internal.connections.sync.writeSnapshot, { creatorId, platform: "tiktok", accountId: "acc", day: "2026-09-05", followers: 2 });
    await t.mutation(internal.connections.sync.writeSnapshot, { creatorId, platform: "tiktok", accountId: "acc", day: "2026-09-05", followers: 3 });
    const rows = await t.run((ctx) => ctx.db.query("followerSnapshots").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].followers).toBe(3);
  });

  it("the delta, followers and the synced webhook are all wired", async () => {
    const { readFileSync } = await import("node:fs");
    const crons = readFileSync(new URL("../../crons.ts", import.meta.url), "utf8");
    expect(crons).toMatch(/connections\.sync\.delta/);
    expect(crons).toMatch(/connections\.sync\.followers/);
    const hook = readFileSync(new URL("../zernio.ts", import.meta.url), "utf8");
    expect(hook).toMatch(/analytics\.synced/);
  });
});

describe("one post, one row, whoever sees it first (live 2026-09-05)", () => {
  it("a row the connected feed created is claimed by the scrape, keeps its numbers, and is a photo without a duration", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await t.run((ctx) => seedCreator(ctx, "a", { channel: { paired: true } }));
    const ig = conn({ platform: "instagram", postId: "DbrZ8lIlxma", url: "https://www.instagram.com/p/DbrZ8lIlxma/", views: 3, reach: 3, durationSec: null });
    await observed(t, { creatorId, connected: ig });
    const before = await t.run(async (ctx) => await ctx.db.query("ownPosts").collect());
    expect(before.length).toBe(1);
    expect(before[0].contentType, "no duration on Instagram means a photo, not a video to transcribe").toBe("photo");

    await t.mutation(internal.onboarding.ingest.upsertOwnPosts, {
      creatorId,
      now: NOW,
      posts: [{ platform: "instagram", postId: "3712345678901234567", url: "https://www.instagram.com/p/DbrZ8lIlxma/?igsh=x", caption: "first one #tea #matcha", mediaType: "image", postedAt: NOW - 86_400_000, videoDurationSec: null, metrics: { viewCount: null, likeCount: 2, commentCount: 0, shareCount: null, saveCount: null } }],
    });
    const after = await t.run(async (ctx) => await ctx.db.query("ownPosts").collect());
    expect(after.length, "the scrape must join the connected row by URL, not create a twin").toBe(1);
    expect(after[0].postId).toBe("3712345678901234567");
    expect(after[0].hashtags).toEqual(["tea", "matcha"]);
    expect(after[0].connected?.reach, "connected numbers survive the join").toBe(3);
  });
});

describe("delta: an expired cursor starts the feed over (staging failed hourly from 2026-10-02)", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("knows the expired-cursor refusal and nothing else", () => {
    expect(cursorExpired(new Error('Zernio 400 on https://zernio.com/api/v1/analytics/delta?cursor=x: {"error":"This cursor is older than the delta feed retention window. Re-bootstrap from GET /v1/analytics/delta"}'))).toBe(true);
    expect(cursorExpired(new Error("Zernio 500 on https://zernio.com/api/v1/analytics/delta: oops"))).toBe(false);
    expect(cursorExpired(new Error("Zernio 400 on x: bad platform"))).toBe(false);
  });
  it("clears the cursor, asks again without it, and saves the new one", async () => {
    process.env.ZERNIO_API_KEY = "test_key_not_real";
    const t = convexTest(schema, modules);
    await t.mutation(internal.connections.sync.setCursor, { key: "zernio:analytics:delta", value: "old" });
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      urls.push(String(input));
      if (String(input).includes("cursor=old")) return new Response(JSON.stringify({ error: "This cursor is older than the delta feed retention window. Re-bootstrap from GET /v1/analytics/delta" }), { status: 400 });
      return new Response(JSON.stringify({ data: [], nextCursor: "fresh", hasMore: false }), { status: 200 });
    }));
    await t.action(internal.connections.sync.delta, {});
    expect(urls).toHaveLength(2);
    expect(urls[1]).not.toContain("cursor=");
    expect(await t.query(internal.connections.sync.cursor, { key: "zernio:analytics:delta" })).toBe("fresh");
    const health = await t.run((ctx) => ctx.db.query("vendorHealth").collect());
    expect(health.map((h) => [h.check, h.ok])).toEqual([["delta_rebootstrap", true], ["delta", true]]);
  });
});
