import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../../schema";
import { internal } from "../../_generated/api";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import type { ActionCtx } from "../../_generated/server";
import { craftOnly, linkedWatch, matchesPost, observationKey, PUBLIC_WATCH } from "../publicWatch";
import { detailVisibility } from "../../integrations/scrapeCreators/platforms/tiktok";
import { DAY, MINUTE } from "../../reads/policy";

const link = {
  platform: "tiktok",
  url: "https://www.tiktok.com/@testcraft/video/1234",
  handle: "testcraft",
  postId: "1234",
} as const;
const post = {
  ...link,
  visibility: "public",
  authorHandle: "TestCraft",
  videoUrl: "https://media.example.invalid/token",
  videoDurationSec: 12,
  postedAt: 1234567890,
  caption: "private words from a message",
  mediaType: "video",
  metrics: { viewCount: 50 },
};
const sample = {
  firstSecond: "A lid drops.",
  firstThree: "Cut to the other side.",
  them: { private: "hidden" },
  signature: "identifying",
  caption: "never copy",
  stats: { views: 8000 },
  aFriendWouldNotice: "private",
  beats: [
    { atSec: 0, what: "Pan.", owner: "hidden" },
    { atSec: 15, what: "invalid time" },
    { atSec: 1, what: "@private" },
  ],
  hook: { visualDevice: "Close-up", spokenLine: "identifier", secondsToHook: 120 },
  textOverlay: { style: "https://bad.example", timing: "first-second" },
  craft: { voice: "over", transitions: ["fast cut", "email@test.example"] },
  payoff: { atSec: 12 },
};
const watch = vi.fn<Parameters<typeof linkedWatch>[3]>(async () => ({
  text: JSON.stringify(sample),
}));
const response = () => new Response(Uint8Array.of(1, 2, 3), { headers: { "content-type": "video/mp4" } });
const media = vi.fn(async () => response());
beforeEach(() => {
  vi.stubEnv("ENVIRONMENT_NAME", "test");
  vi.stubGlobal("fetch", media);
});
afterEach(() => {
  media.mockReset();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
function info(value: unknown = post, extra = {}) {
  return { value, key: "post.info:test", fetchedAt: Date.now(), ...extra };
}
async function setup() {
  const t = convexTest(schema, modules);
  const [me, friend] = await t.run(async (ctx) => [await seedCreator(ctx, "owner"), await seedCreator(ctx, "friend")]);
  const reader = vi.fn<(ref:unknown, params:unknown)=>Promise<ReturnType<typeof info>>>(async () => info());
  const ctx = { runQuery: t.query, runMutation: t.mutation, runAction: reader } as unknown as ActionCtx;
  const rows = () => t.run((ctx) => ctx.db.query("readCache").collect());
  const get = (id = me) => linkedWatch(ctx, id, link, watch);
  return { t, me, friend, get, rows, reader };
}

describe("a shared observation needs a current, matching, publicly visible post", () => {
  it("requires evidence of public visibility and drops deleted, restricted and unreviewed videos", () => {
    const flags = { status: { private_status: 0, is_delete: false, is_prohibited: false }, author: { secret: 0 } };
    expect(detailVisibility(flags)).toBe("public");
    expect(detailVisibility({})).toBe("unknown");
    expect(detailVisibility({ status: flags.status })).toBe("unknown");
    for (const changes of [
      { private_status: 1 },
      { private_status: "1" },
      { is_delete: true },
      { is_prohibited: true },
      { in_reviewing: true },
    ])
      expect(detailVisibility({ ...flags, status: { ...flags.status, ...changes } })).toBe("restricted");
    for (const author of [{ secret: 1 }, { privateAccount: true }, { prevent_download: true }])
      expect(detailVisibility({ ...flags, author })).toBe("restricted");
  });
  it("will not match a mismatched permalink, author, type or ID", () => {
    for (const v of [
      { ...post, postId: "77" },
      { ...post, authorHandle: "someone" },
      { ...post, mediaType: "image" },
      { ...post, visibility: "restricted" },
      { ...post, authorHandle: null },
    ])
      expect(matchesPost(link, v)).toBe(false);
    expect(matchesPost({ ...link, url: link.url.replace("www.tiktok", "other.tiktok") }, post)).toBe(false);
    expect(matchesPost({ ...link, url: link.url + "?t=tracking" }, post)).toBe(true);
  });
  it("retains only bounded observable craft fields and valid in-file times", () => {
    expect(craftOnly("{}", 12)).toBeNull();
    expect(craftOnly({ firstSecond: "unknown", firstThree: "@junk" }, 12)).toBeNull();
    const card = craftOnly(sample, 12);
    expect(card).toMatchObject({
      beats: [{ atSec: 0, what: "Pan." }],
      hook: { visualDevice: "Close-up", secondsToHook: null },
      textOverlay: { style: "" },
      craft: { transitions: ["fast cut"] },
      payoff: { atSec: null },
    });
    expect(JSON.stringify(card)).not.toMatch(/hidden|identifier|never copy|private|caption|stats|https|signature/);
    expect(craftOnly(card, 12)).toEqual(card);
  });
  it("coalesces simultaneous reads across creators and refreshes stats separately", async () => {
    const { t, get, reader, rows, me, friend } = await setup();
    const all = await Promise.all([get(me), get(friend), get(me), get(friend)]);
    expect(all.filter((x) => x.reused === false)).toHaveLength(1);
    expect(media).toHaveBeenCalledTimes(1);
    expect(watch).toHaveBeenCalledTimes(1);
    expect(watch.mock.calls[0][3]).toBe(true);
    expect(watch.mock.calls[0][2]).not.toMatch(/private words|their own|aFriendWouldNotice/);
    reader.mockResolvedValueOnce(info({ ...post, metrics: { viewCount: 500 }, videoUrl: "https://other.example.invalid" }));
    expect(await get(friend)).toMatchObject({ reused: true, post: { metrics: { viewCount: 500 } } });
    expect(reader).toHaveBeenCalledTimes(5);
    const data = await rows();
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({ params: {}, kind: PUBLIC_WATCH, credits: 0 });
    expect(data[0].expiresAt - data[0].fetchedAt!).toBe(DAY);
    expect(JSON.stringify(data)).not.toMatch(/http|testcraft|private words|hidden|@private|identifying|caption|stats/);
    expect(await t.run((ctx) => ctx.db.query("costEvents").collect())).toEqual([]);
    reader.mockResolvedValueOnce(info({ ...post, caption: "amended" }));
    await get();
    expect(watch).toHaveBeenCalledTimes(2);
    expect(await rows()).toHaveLength(2);
  });
  it("cannot reuse after revocation or a fixture, missing data, or a mismatched creator", async () => {
    const { get, reader, rows } = await setup();
    await get();
    for (const value of [
      null,
      { ...post, visibility: "restricted" },
      { ...post, authorHandle: "other" },
      { ...post, postId: "5678" },
      { ...post, videoUrl: null },
    ]) {
      reader.mockResolvedValueOnce(info(value));
      const r = await get();
      expect(r.card).toBeNull();
      expect(r.transcriptOK).not.toBe(true);
    }
    for (const flag of [{ simulated: true }, { key: "fixture:recorded:test" }]) {
      reader.mockResolvedValueOnce(info(post, flag));
      expect((await get()).card).toBeNull();
    }
    expect(watch).toHaveBeenCalledTimes(1);
    reader.mockResolvedValueOnce(info({ ...post, visibility: "unknown" }));
    expect((await get()).reused).toBe(false);
    expect(watch.mock.calls[1][3]).toBe(false);
    expect(await rows()).toHaveLength(1);
    expect(await observationKey(link, info(post, { fetchedAt: Date.now() - 15 * MINUTE }), Date.now())).toBeNull();
    expect(await observationKey(link, info({ ...post, url: "https://example.invalid/video" }), Date.now())).toBeNull();
  });
  it("renews an expired URL once and never revives a stale success through the transcript", async () => {
    const { get, reader, rows } = await setup();
    const t = Date.now() - 1000;
    reader.mockResolvedValueOnce(info(post, { fetchedAt: t })).mockResolvedValueOnce(info(null));
    media.mockResolvedValueOnce(new Response("", { status: 403 }));
    expect(await get()).toMatchObject({ card: null, post: null });
    expect(reader.mock.calls[1][1]).toMatchObject({ force: true, refreshOf: t });
    expect(media).toHaveBeenCalledTimes(1);
    expect(watch).not.toHaveBeenCalled();
    expect((await rows())[0].error).toBeDefined();
    expect((await get()).card).toBeNull();
    expect(media).toHaveBeenCalledTimes(1);
  });
  it("keeps media errors short and refreshes signed bytes only under the right key", async () => {
    const { get, reader } = await setup();
    media.mockResolvedValueOnce(new Response("", { status: 401 }));
    reader
      .mockResolvedValueOnce(info())
      .mockResolvedValueOnce(info({ ...post, videoUrl: "https://cdn.example.invalid/renewed" }));
    expect((await get()).card?.firstSecond).toBe("A lid drops.");
    expect(media).toHaveBeenCalledTimes(2);
    expect(watch).toHaveBeenCalledTimes(1);
  });
  it("upgrades one private read, never downgrades or shares it, and ignores late storage", async () => {
    const { t, me, friend } = await setup();
    const ownPostId = await t.run((ctx) =>
      ctx.db.insert("ownPosts", {
        creatorId: me,
        platform: "tiktok",
        postId: link.postId,
        url: link.url,
        caption: "own",
        createTime: Date.now(),
        contentType: "video",
        hashtags: [],
        metrics: { views: 1, comments: 0, shares: 0, likes: 0 },
        metricsAsOf: Date.now(),
        source: "scrape",
      }),
    );
    const ref = internal.onboarding.watch,
      base = { creatorId: me, ownPostId };
    const read = { ...base, model: "test", depth: "read", card: {} } as const;
    const save = { ...base, model: "test", depth: "watch", card: sample } as const;
    const id = await t.mutation(ref.storeRead, read);
    expect(await t.mutation(ref.storeRead, { ...save, creatorId: friend })).toBeNull();
    expect(await t.mutation(ref.storeRead, save)).toBe(id);
    expect(await t.mutation(ref.storeRead, read)).toBe(id);
    expect(await t.query(ref.priorWatch, { ...base, creatorId: friend })).toBeNull();
    expect(await t.query(ref.priorWatch, base)).toMatchObject({ depth: "watch", card: sample });
    expect(await t.run((ctx) => ctx.db.query("ownPostReads").collect())).toHaveLength(1);
    vi.stubEnv("GOOGLE_API_KEY", "test");
    expect(await t.action(ref.watchPost, base)).toEqual({ watched: true, costUsd: 0 });
    expect(media).not.toHaveBeenCalled();
    await t.run((ctx) => ctx.db.delete(ownPostId));
    expect(await t.mutation(ref.storeRead, save)).toBeNull();
    expect(await t.query(ref.priorWatch, base)).toBeNull();
  });
});
