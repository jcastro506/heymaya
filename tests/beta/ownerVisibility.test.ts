/** One pilot post should have the same owner everywhere, even if someone opens
 * an old Messages link while an import is being removed. Synthetic DB only. */
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import schema from "../../convex/schema";
import { modules } from "../_modules";
import { seedCreator } from "../lib/creatorRow";

const NOW = Date.UTC(2026, 9, 1, 15);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const POST = "7412345678901234567";
const URL = "https://www.tiktok.com/@tt_ivy/video/" + POST;
const PRIVATE = "a specific caption for this test";
const account = { accountId: "owner-a", username: "tt_ivy", platform: "tiktok", canFetchAnalytics: true, needsReconnect: false } as const;
const report = {
  accountId: account.accountId, asOf: NOW - HOUR, syncStatus: "synced", views: 2500, reach: 1000,
  likes: 50, comments: 6, shares: 10, saves: null, impressions: null, clicks: null, follows: null,
  avgWatchMs: null, totalWatchMs: null, skipRatePct: null, durationSec: 17, retentionAt3s: 0.41, completionRate: 0.18,
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network call"); }));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.clearAllTimers();
  vi.useRealTimers();
});

async function pilot() {
  const t = convexTest(schema, modules);
  const creatorId = await t.run(ctx => seedCreator(ctx, "ivy", {
    createdAt: NOW - 20 * DAY, beta: { slot: 1, joinedAt: NOW - 20 * DAY, adultConfirmedAt: NOW - 20 * DAY },
    channel: { paired: true, pairedAt: NOW - 20 * DAY, kind: "imessage" }, plan: { status: "comped", founding: false },
  }));
  const owner = t.withIdentity({ subject: "u_ivy" });
  const patch = (changes: Partial<Doc<"creators">>) => t.run(ctx => ctx.db.patch(creatorId, changes));
  const connect = async () => {
    await patch({ ownership: "verified" });
    return await t.run(ctx => ctx.db.insert("connections", {
      creatorId, provider: "zernio", zernioGeneration: 2, zernioAccountId: account.accountId,
      status: "connected", zernioAccounts: [account], updatedAt: NOW - 10 * DAY,
    }));
  };
  const add = (changes: Partial<Doc<"ownPosts">> = {}) => t.run(ctx => ctx.db.insert("ownPosts", {
    creatorId, platform: "tiktok", postId: POST, url: URL, caption: PRIVATE, hashtags: [], contentType: "video",
    source: "scrape", createTime: NOW - 3 * DAY, metricsAsOf: NOW, metrics: { views: 210, likes: 12, comments: 1, shares: 2 },
    ...changes,
  }));
  const cover = (key = POST) => t.run(async ctx => {
    const storageId = await ctx.storage.store(new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }));
    await ctx.db.insert("media", { platform: "tiktok", kind: "cover", key, sourceUrl: "https://p16.tiktokcdn.com/c.jpg", state: "stored", storageId, attempts: 0, at: NOW });
  });
  const read = async (id: Id<"ownPosts">) => ({
    today: (await owner.query(api.ui.today, {}))?.week,
    results: (await owner.query(api.ui.results, {}))?.week,
    analytics: (await owner.query(api.ui.analytics, {}))?.posts,
    post: await owner.query(api.ui.post, { id }),
    link: await t.query(internal.ui.ownsObject, { kind: "post", creatorId, id }),
  });
  return { t, owner, creatorId, patch, connect, add, cover, read };
}

const empty = { today: [], results: [], analytics: [], post: null, link: false };

describe("pilot video permissions", () => {
  it("lets a creator see the correct public video and cover before connecting", async () => {
    const w = await pilot();
    const id = await w.add();
    await w.cover();
    const view = await w.read(id);
    const video = { id, url: URL, cover: expect.stringMatching(/^https?:\/\//) };
    expect(view).toMatchObject({
      today: [video], results: [{ id, url: URL, views: 210 }], analytics: [video],
      post: { ...video, caption: PRIVATE, headline: { basis: "public", value: 210 }, connected: null }, link: true,
    });
  });

  it("does not carry yesterday's caption and cover over to today's different public handle", async () => {
    const w = await pilot();
    const id = await w.add();
    await w.cover();
    await w.patch({ handles: { tiktok: "other_profile" } });
    expect(await w.read(id)).toEqual(empty);
  });

  it("stops serving a removed video on all surfaces before cleanup finishes", async () => {
    const w = await pilot();
    const conn = await w.connect();
    const id = await w.add({ connected: report });
    await w.cover();
    expect((await w.read(id)).post?.connected?.views).toBe(report.views);
    await w.t.run(ctx => ctx.db.patch(conn, { zernioRemovedPosts: [{ postId: POST, at: NOW }] }));
    expect(await w.read(id)).toEqual(empty);
  });

  it("does not use the ID embedded in a different video's URL as a cover key", async () => {
    const w = await pilot();
    const id = await w.add({ url: URL + "8" });
    await w.cover(POST + "8");
    expect(await w.read(id)).toEqual(empty);
  });
});

describe("owner-only evidence and public fallback", () => {
  it("lets a creator read authorized reach without exposing the account ID", async () => {
    const w = await pilot();
    await w.connect();
    const id = await w.add({
      source: "zernio", connected: report, url: URL + "?sender=private#tracking",
      metricsAsOf: report.asOf, metrics: { views: report.views, likes: 50, comments: 6, shares: 10 },
    });
    const view = await w.read(id);
    const headline = { basis: "connected", what: "reach", value: report.reach };
    expect(view).toMatchObject({
      today: [{ id, url: URL, views: report.views }], results: [{ id, url: URL, source: "zernio" }],
      analytics: [{ id, url: URL, headline }], link: true,
      post: { id, url: URL, headline, connected: { views: report.views, reach: report.reach }, publicCounts: { views: null } },
    });
    expect(JSON.stringify(view)).not.toMatch(/owner-a|private|tracking/);
  });

  it.each([
    ["no account", { accountId: undefined }], ["other account", { accountId: "owner-b" }],
    ["before publication", { asOf: NOW - 3 * DAY - 1 }], ["future", { asOf: NOW + 1 }],
    ["sync failed", { syncStatus: "failed" }],
  ] as const)("excludes a report with %s but keeps independent public counts", async (_, changes) => {
    const w = await pilot();
    await w.connect();
    const id = await w.add({ source: "zernio", connected: { ...report, ...changes }, reachMultiple: 9 });
    expect(await w.read(id)).toEqual(empty);
    await w.t.run(ctx => ctx.db.patch(id, { source: "scrape" }));
    const headline = { basis: "public", value: 210 };
    expect(await w.read(id)).toMatchObject({
      today: [{ id, views: 210 }], results: [{ id, views: 210 }], analytics: [{ id, headline, multiple: null }],
      post: { id, headline, connected: null, connectedAsOf: null, multiple: null }, link: true,
    });
  });

  it.each(["repair", "unverified", "other account", "no permission", "paused", "ambiguous", "missing username"] as const)(
    "stops crediting owner numbers on %s without hiding this handle's public video", async change => {
      const w = await pilot();
      const conn = await w.connect();
      const id = await w.add({ connected: report });
      const privateId = await w.add({ postId: "983", url: URL.replace(POST, "983"), source: "zernio", connected: report });
      await w.t.run(async ctx => {
        for (const [accountId, followers] of [[account.accountId, 8091], ["public:tiktok:tt_ivy", 7042]] as const) {
          await ctx.db.insert("followerSnapshots", { creatorId: w.creatorId, platform: "tiktok", accountId, followers, day: "2026-10-01", at: NOW - HOUR });
        }
      });
      expect((await w.owner.query(api.ui.analytics, {}))?.accounts[0]).toMatchObject({ connected: true, followers: 8091, posts: 2 });
      const other = { ...account, accountId: "owner-b" };
      switch (change) {
        case "unverified": await w.patch({ ownership: "unverified" }); break;
        case "paused": await w.patch({ plan: { status: "paused", founding: false } }); break;
        case "repair": await w.t.run(ctx => ctx.db.patch(conn, { status: "needs_reconnect" })); break;
        case "no permission": await w.t.run(ctx => ctx.db.patch(conn, { zernioAccounts: [{ ...account, canFetchAnalytics: false }] })); break;
        case "other account": await w.t.run(ctx => ctx.db.patch(conn, { zernioAccountId: other.accountId, zernioAccounts: [other] })); break;
        case "missing username": await w.t.run(ctx => ctx.db.patch(conn, {
          zernioGeneration: undefined, zernioAccounts: [{ ...account, username: undefined }],
        })); break;
        case "ambiguous": await w.t.run(ctx => ctx.db.patch(conn, { zernioAccounts: [account, other] })); break;
      }
      const view = await w.read(privateId);
      expect(view).toMatchObject({
        today: [{ id }], results: [{ id }], analytics: [{ id, headline: { basis: "public", value: 210 } }],
        post: null, link: false,
      });
      const after = await w.owner.query(api.ui.analytics, {});
      expect(after?.accounts[0]).toMatchObject({
        posts: 1, growth: null, followers: change === "other account" ? null : 7042, connected: change === "other account",
      });
      expect(await w.owner.query(api.ui.post, { id })).toMatchObject({ connected: null, publicCounts: { views: 210 } });
    },
  );

  it("removes imported rows during real disconnect and keeps the creator's own saved screenshot", async () => {
    const w = await pilot();
    await w.connect();
    const id = await w.add({ connected: report });
    const saved = await w.add({ postId: "118", url: URL.replace(POST, "118"), source: "screenshot", connected: report });
    const social = internal.connections.zernio;
    const args = { creatorId: w.creatorId };
    const started = await w.t.mutation(social.beginDisconnect, args);
    expect(started?.imported).toBe(true);
    const manual = { id: saved, headline: { basis: "public", value: 210 } };
    expect(await w.read(id)).toMatchObject({ today: [{ id: saved }], results: [], analytics: [manual], post: null, link: false });
    expect(await w.read(saved)).toMatchObject({ post: { ...manual, connected: null }, link: true });
    const cleanup = { ...args, generation: started!.generation };
    expect(await w.t.mutation(social.clearImported, { ...cleanup, drain: true })).toBe(true);
    await w.t.mutation(social.forget, cleanup);
    expect((await w.read(id)).post).toBeNull();
    expect(await w.read(saved)).toMatchObject({ post: { ...manual, connected: null }, link: true });
  });

  it("restores the original public profile after a cancelled first connection without importing owner data", async () => {
    const w = await pilot();
    const id = await w.add();
    await w.t.run(ctx => ctx.db.insert("connections", {
      creatorId: w.creatorId, provider: "zernio", status: "attention", zernioProfileId: "pending", updatedAt: NOW,
    }));
    const social = internal.connections.zernio;
    const started = await w.t.mutation(social.beginDisconnect, { creatorId: w.creatorId });
    expect(started?.imported).toBe(false);
    expect(await w.read(id)).toEqual(empty);
    await w.t.mutation(social.forget, { creatorId: w.creatorId, generation: started!.generation });
    expect(await w.read(id)).toMatchObject({
      today: [{ id }], results: [{ id }], analytics: [{ id }], post: { id, connected: null }, link: true,
    });
  });
});

describe("the source for a video and its comparisons", () => {
  it.each([
    URL.replace("https:", "http:"), URL.replace(".com/", ".com.invalid/"),
    URL.replace("tt_ivy", "other"), URL.replace("@tt_ivy", "@tt_ivy%2Fother"),
    URL + "/repost", "https://example.invalid/?" + URL, "https://www.tiktok.com/@" + account.username,
  ])("a valid grant never makes this link evidence of a particular TikTok %s", async url => {
    const w = await pilot();
    await w.connect();
    const id = await w.add({ url, source: "zernio", connected: report });
    expect(await w.read(id)).toEqual(empty);
  });

  it("keeps a mobile photo link, drops referral fields and normalizes owner matching", async () => {
    const w = await pilot();
    await w.patch({ handles: { tiktok: "@TT_ivy" } });
    const url = "https://m.tiktok.com/@tt_IVY/photo/" + POST + "/";
    const id = await w.add({ url: url + "?sender=identifier", contentType: "carousel" });
    const link = { id, url };
    expect(await w.read(id)).toMatchObject({
      today: [link], results: [link], analytics: [link], post: link, link: true,
    });
  });

  it.each([NOW + 1, NOW - 3 * DAY - 1])("cannot count an impossible measurement date %d", async metricsAsOf => {
    const w = await pilot();
    const id = await w.add({ metricsAsOf });
    expect(await w.read(id)).toEqual(empty);
  });

  it("does not let a removed sibling supply a diagnosis, experiment or account count", async () => {
    const w = await pilot();
    const conn = await w.connect();
    const ids: Id<"ownPosts">[] = [];
    for (let i = 0; i < 6; i++) {
      const postId = String(1000 + i);
      ids.push(await w.add({
        postId, url: URL.replace(POST, postId), durationSec: i % 2 ? 10 : 21, createTime: NOW - (3 + i) * DAY,
        connected: { ...report, reach: i === 0 ? 2000 : 1000 },
      }));
    }
    const baseline = await w.owner.query(api.ui.analytics, {});
    expect(baseline?.experiment).toMatchObject({ shorter: { count: 3 }, longer: { count: 3 } });
    expect((await w.owner.query(api.ui.post, { id: ids[0] }))?.derived?.reachMultiple).toBe(2);
    await w.t.run(ctx => ctx.db.patch(conn, {
      zernioRemovedPosts: ["1001", "1002", "1003"].map(postId => ({ postId, at: NOW })),
    }));
    const after = await w.owner.query(api.ui.analytics, {});
    expect(after).toMatchObject({ accounts: [{ posts: 3 }], experiment: null });
    expect((await w.owner.query(api.ui.post, { id: ids[0] }))?.derived?.reachMultiple).toBeNull();
  });

  it("denies another tenant's ID even with the same public handle and a valid cover", async () => {
    const w = await pilot();
    const creatorId = await w.t.run(ctx => seedCreator(ctx, "ivy_other", { handles: { tiktok: account.username } }));
    const id = await w.add({ creatorId });
    await w.cover();
    expect(await w.read(id)).toEqual(empty);
    expect(await w.t.query(api.ui.post, { id })).toBeNull();
    expect(await w.t.query(api.ui.analytics, {})).toBeNull();
  });

  it("rejects an old Messages link as soon as account deletion begins", async () => {
    const w = await pilot();
    const id = await w.add();
    await w.patch({ plan: { status: "deleting", founding: false } });
    expect(await w.read(id)).toMatchObject({ today: [], post: null, link: false });
    expect(await w.owner.query(api.ui.analytics, {})).toBeNull();
  });

  it("respects legacy single-account reports recorded before account IDs were captured", async () => {
    const w = await pilot();
    await w.patch({ beta: undefined });
    await w.connect();
    const id = await w.add({ source: "zernio", connected: { ...report, accountId: undefined } });
    const headline = { basis: "connected", value: report.reach };
    expect(await w.read(id)).toMatchObject({ analytics: [{ id, headline }], post: { id, headline }, link: true });
  });
});

describe("a post remains the same evidence in Messages and delayed work", () => {
  it.each(["account switch", "removal", "reused URL", "unconfirmed owner"] as const)(
    "invalidates queued work and drafts after %s", async (reason) => {
      vi.stubEnv("LINQ_LINE_NUMBER", "+12025550111");
      const w = await pilot();
      const connection = await w.connect();
      const id = await w.add({ source:"zernio", connected:report });
      const byUrl = () => w.t.query(internal.connections.numbers.forUrl,{ creatorId:w.creatorId, url:URL });
      const byId = () => w.t.query(internal.connections.numbers.forPost,{ ownPostId:id });
      const normal = () => w.t.query(internal.connections.numbers.normals,{ creatorId:w.creatorId });
      const imported = () => w.t.query(internal.onboarding.ingest.ownPostsFor, {creatorId:w.creatorId});
      const draft = () => w.owner.mutation(api.share.askMaya,{ kind:"post", id });
      expect((await byUrl())?.headline.basis).toBe("connected");
      expect((await byId())?.headline.basis).toBe("connected");
      expect((await normal()).connectedPosts).toBe(1);
      expect(await imported()).toHaveLength(1);
      if (reason === "removal") await w.t.run(ctx => ctx.db.patch(connection,{ zernioRemovedPosts:[{postId:POST,at:NOW}] }));
      if (reason === "account switch") await w.patch({handles:{tiktok:"new_profile"}});
      if (reason === "reused URL") await w.t.run(ctx=>ctx.db.patch(id,{url:URL+"000"}));
      if (reason === "unconfirmed owner") await w.patch({ownership:"unverified"});
      expect(await draft()).toEqual({ok:false});
      expect(await byUrl()).toBeNull();
      expect(await byId()).toBeNull();
      expect(await normal()).toEqual({connectedPosts:0,reach:null});
      expect(await imported()).toEqual([]);
      await w.t.mutation(internal.onboarding.ingest.storeTranscript,{ownPostId:id,transcript:"late worker",sample:["stale"]});
      expect((await w.t.run(ctx=>ctx.db.get(id)))?.transcript).toBeUndefined();
      expect(await w.t.run(ctx=>ctx.db.query("userActions").collect())).toHaveLength(0);
    },
  );

  it("requires the same handle, kind, complete video ID and host before showing private numbers",async()=>{
    const w=await pilot();
    await w.connect();
    await w.add({source:"zernio",connected:report});
    const lookup=(url:string)=>w.t.query(internal.connections.numbers.forUrl,{creatorId:w.creatorId,url});
    for(const href of [URL, URL.replace("www.","m.").replace("tt_ivy","TT_Ivy")+"/?ref=hi",URL.replace("www.","")+"#share"]) {
      expect((await lookup(href))?.headline.basis).toBe("connected");
    }
    for(const href of [URL.replace("tt_ivy","someone"),URL.replace("video","photo"),URL+"9",URL+"xyz",
      URL.replace("tiktok.com","tiktok.com.example.org"), "https://www.instagram.com/reel/"+POST,
      URL.replace("tt_ivy","wrong/../@tt_ivy"),"https://example.org/?to="+URL]) {
      expect(await lookup(href)).toBeNull();
    }
    await w.add({source:"zernio",connected:report});
    expect(await lookup(URL)).toBeNull();
  });

  it.each([
    [URL,true],
    [URL.replace("tt_ivy","someone"),false],
    [URL+"abc",false],
    [URL+"?share=test",true],
    ["https://vm.tiktok.com/abcd",true],
    [URL+" "+URL,false],
    ["https://example.org/?to="+URL,false],
  ] as const)("rechecks the original promotion disclosure for %s",async(raw,ok)=>{
    const w=await pilot();
    await w.connect();
    const id=await w.add({source:"zernio",connected:report});
    const messageId=await w.t.run(ctx=>ctx.db.insert("messages",{
      creatorId:w.creatorId, direction:"in", surface:"imessage", kind:"inbound",ts:NOW,body:"I boosted this. "+raw,
    }));
    const changed=await w.t.mutation(internal.core.learning.fromLink,{creatorId:w.creatorId,postId:POST,messageId,url:URL});
    expect(changed.ok).toBe(ok);
    expect((await w.t.run(ctx=>ctx.db.get(id)))?.promotedAt!==undefined).toBe(ok);
  });

  it("can open a draft for a current visible video", async () => {
    vi.stubEnv("LINQ_LINE_NUMBER", "+12025550111");
    const w = await pilot();
    const id = await w.add();
    const result = await w.owner.mutation(api.share.askMaya,{ kind:"post",id });
    expect(result.ok).toBe(true);
    expect(result.draft).toContain(PRIVATE);
    expect(await w.t.run(ctx=>ctx.db.query("messages").collect())).toHaveLength(0);
  });
});
