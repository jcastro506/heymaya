import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import schema from "../../schema";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { fixtureCallCount, resetFixtureClients } from "../../reads/read";
import { syncSchedule } from "../../lib/scheduleRow";
import { DAY_MS, HOUR_MS, PAGE_INTERESTS, discoveryTopic, dueTopics, regionFor, groupTopics } from "../../lib/discovery";
import { lanePosts } from "../discovery";
import { laneSounds } from "../trends";

const now = Date.UTC(2026, 11, 16, 17);
const make = () => convexTest(schema, modules);
type DB = ReturnType<typeof make>;
const seed = (t: DB, suffix: string, fields: Record<string, unknown> = {}) =>
  t.run((ctx) =>
    seedCreator(ctx, suffix, {
      channel: { paired: true },
      dossier: { keywords: ["Half-marathon training"] },
      ...fields,
    }),
  );
const add = (t: DB, creatorId: Id<"creators">, handle = "runwithcarly") =>
  t.run((ctx) =>
    ctx.db.insert("trackedAccounts", {
      creatorId,
      handle,
      platform: "tiktok",
      status: "active",
      addedBy: "creator",
      baselineN: 0,
      createdAt: now,
    }),
  );
const post = (i: number, hours: number, caption = "", views = 900) => ({
  postId: String(i),
  authorHandle: "runner",
  postedAt: now - hours * HOUR_MS,
  url: "https://www.tiktok.com/@runner/video/" + i,
  caption,
  metrics: { viewCount: views, likeCount: 5, commentCount: 2, shareCount: 3, saveCount: null },
  clipId: "sound",
});
const sampler = internal.scout.sampler,
  sweep = internal.scout.sweep;
beforeEach(() => {
  vi.stubEnv("SCRAPE_FIXTURES", "spec");
  vi.stubEnv("ENVIRONMENT_NAME", "test");
  resetFixtureClients();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  resetFixtureClients();
});

describe("source identity", () => {
  it("matches only curated variants and the chosen market", () => {
    expect(discoveryTopic("  #Half-Marathon   TRAINING ")).toBe("half marathon training");
    expect(discoveryTopic(" #skinCare ")).toBe("skincare");
    for (const word of ["trail running", "sprint training", "café", "cafe", "日本の朝食", "run"])
      expect(discoveryTopic(word)).toBe(word);
    for (const word of ["#fyp", "viral", "", "a@b.test", "https://t.co/b", "runner 212-555-0142", "GB|running"])
      expect(discoveryTopic(word)).toBeNull();
    expect(regionFor("Europe/London")).toBe("GB");
    expect(regionFor("America/Vancouver")).toBe("CA");
    expect(regionFor("Europe/London", "NZ")).toBe("NZ");
    const rows = ["UTC", "Europe/London", "UTC"].map((timezone, i) => ({
      creatorId: String(i) as Id<"creators">,
      status: "comped",
      paired: true,
      timezone,
      isEval: false,
      keywords: [i ? "meal prep" : "#MealPrep"],
    }));
    expect(groupTopics(rows, now)).toEqual([
      { keyword: "meal prep", region: "US", creatorIds: ["0", "2"] },
      { keyword: "meal prep", region: "GB", creatorIds: ["1"] },
    ]);
  });
  it("rotates extra interests without starving the first two or the last one", () => {
    for (let n = 1; n <= 8; n++) {
      const keywords = Array.from({ length: n }, (_, i) => "training " + i);
      const passes = [0, 1, 2].map((d) => dueTopics({ keywords }, now + d * DAY_MS));
      expect(new Set(passes.flat())).toEqual(new Set(keywords));
      for (const p of passes) {
        expect(p.slice(0, 2)).toEqual(keywords.slice(0, 2));
        expect(p).toHaveLength(Math.min(4, n));
        expect(new Set(p).size).toBe(p.length);
      }
    }
  });
  it("two unrelated markets do not turn one sound into a topic trend", () => {
    const base = { clipId: "abc", keywords: ["running"], url: "example", views: 10, platform: "tiktok", createTime: now };
    const a = { ...base, region: "US", authorHandle: "a" },
      b = { ...base, region: "GB", authorHandle: "b" };
    expect(laneSounds([a, b])).toHaveLength(0);
    expect(laneSounds([a, { ...b, region: "US", keywords: ["swimming"] }])).toHaveLength(0);
    expect(laneSounds([a, { ...b, region: "US" }])).toHaveLength(2);
  });
});

describe("fan-out", () => {
  it("spends once across subscription pages and records one observation per source", async () => {
    const t = make();
    const first = await seed(t, "first");
    await t.run(async (ctx) => {
      for (let i = 0; i < PAGE_INTERESTS + 7; i++) {
        const creatorId = i === 0 ? first : await seedCreator(ctx, "c" + i);
        await ctx.db.insert("trackedAccounts", {
          creatorId,
          handle: i % 5 ? "runner" : "@Runner",
          platform: "tiktok",
          status: "active",
          addedBy: "creator",
          baselineN: 0,
          createdAt: now,
        });
      }
    });
    let cursor: string | undefined,
      participants = 0,
      pages = 0;
    do {
      const page = await t.query(sampler.watchPage, { cursor });
      const result = await t.action(sampler.run, { batch: page.groups });
      expect(result.failed).toBe(0);
      participants += result.counts!.subscriptions;
      pages++;
      cursor = page.next;
    } while (cursor);
    expect(fixtureCallCount()).toBe(1);
    expect(pages).toBe(2);
    expect(participants).toBe(PAGE_INTERESTS + 7);
    const report = await t.action(internal.scout.discovery.report, { since: 0, until: Date.now() + 1000 });
    expect(report.sampler).toMatchObject({
      batches: 2,
      subscriptions: PAGE_INTERESTS + 7,
      requested: 2,
      upstream: 1,
      cached: 1,
      grouped: PAGE_INTERESTS + 5,
      savedAgainstPerSubscriber: PAGE_INTERESTS + 6,
      readFailures: 0,
    });
    expect(JSON.stringify(report)).not.toContain(first);
    const rows = await t.run((ctx) => ctx.db.query("trackedAccounts").collect());
    expect(new Set(rows.map((r) => r.lastSampledAt)).size).toBe(1);
    expect(rows[0].lastSampledAt).toBeGreaterThan(0);
    const own = await t.query(sampler.distinctTracked, { creatorId: first });
    expect(own[0].rows).toHaveLength(1);
    expect((await t.action(sampler.run, { batch: own })).accounts).toBe(0);
    expect((await t.run((ctx) => ctx.db.query("readCache").collect())).filter((r) => r.kind === "discovery.v1")).toHaveLength(1);
  }, 30000);
  it("skips a queued unsubscribe or pause before payment and again before fan-out", async () => {
    const t = make(),
      a = await seed(t, "a"),
      b = await seed(t, "b");
    const id = await add(t, a),
      other = await add(t, b);
    const { groups } = await t.query(sampler.watchPage, {});
    expect((await t.query(sampler.dueWatchers, { account: groups[0], now })).rows).toHaveLength(2);
    await t.run(async (ctx) => {
      await ctx.db.patch(id, { status: "removed" });
      await ctx.db.patch(b, { plan: { status: "paused", founding: true } });
      await syncSchedule(ctx.db, b);
    });
    expect((await t.action(sampler.run, { batch: groups })).accounts).toBe(0);
    expect(fixtureCallCount()).toBe(0);
    const payload = {
      handle: "runwithcarly",
      rows: groups[0].rows,
      now,
      n: 10,
      candidates: [{ postId: "1", url: "x", views: 123, ratio: 2, ageHours: 2, clipId: null }],
    };
    expect(await t.mutation(sampler.publishAccounts, payload)).toBe(0);
    expect(await t.run((ctx) => ctx.db.get(other))).not.toHaveProperty("lastSampledAt");
    expect(await t.run((ctx) => ctx.db.query("signals").collect())).toHaveLength(0);
    expect(await t.query(internal.scout.readback.current, { creatorId: b })).toBeNull();
  });
  it("a market change prevents a stale batch buying or publishing a search", async () => {
    const t = make(),
      a = await seed(t, "a");
    const { groups } = await t.query(sweep.topicPage, { now });
    expect(groups[0].region).toBe("US");
    const pick = { postId: "1", url: "link", author: "runner", velocity: 20, views: 60, ageHours: 3 };
    const data = { topic: groups[0], picks: [pick], now, scheduledAt: now };
    expect(await t.mutation(sweep.writeShapes, data)).toEqual({ written: 1 });
    expect(await t.mutation(sweep.writeShapes, data)).toEqual({ written: 0 });
    await t.run(async (ctx) => {
      await ctx.db.patch(a, { discoveryRegion: "GB" });
      await syncSchedule(ctx.db, a);
    });
    expect((await t.action(sweep.run, { batch: groups, scheduledAt: now })).keywords).toBe(0);
    expect(await t.mutation(sweep.writeShapes, { ...data, picks: [{ ...pick, postId: "2" }] })).toEqual({ written: 0 });
    expect((await t.query(internal.scout.gate.railsFor, { creatorId: a, now }))?.candidates).toEqual([]);
    expect(fixtureCallCount()).toBe(0);
  });
  it("reduces reads of quiet accounts and verifies a disappearance on another day", async () => {
    const t = make(),
      a = await seed(t, "a"),
      id = await add(t, a);
    const account = (await t.query(sampler.watchPage, {})).groups[0];
    await t.run((ctx) => ctx.db.patch(id, { lastSampledAt: now - 6 * HOUR_MS, lastPostedAt: now - 30 * DAY_MS }));
    expect((await t.query(sampler.dueWatchers, { account, now })).rows).toEqual([]);
    expect((await t.query(sampler.dueWatchers, { account, now: now + 18 * HOUR_MS })).rows).toHaveLength(1);
    const gone = (observedAt: number) =>
      t.mutation(sampler.markGone, { ids: [id], handle: account.handle, platform: "tiktok", observedAt });
    expect(await gone(now)).toEqual({ retired: 0 });
    expect(await gone(now + 23 * HOUR_MS)).toEqual({ retired: 0 });
    expect(await t.run((ctx) => ctx.db.query("messages").collect())).toHaveLength(0);
    await t.mutation(sampler.publishAccounts, {
      handle: account.handle,
      rows: account.rows,
      now: now + DAY_MS,
      n: 0,
      candidates: [],
    });
    expect(await gone(now + 2 * DAY_MS)).toEqual({ retired: 0 });
    expect(await gone(now + 3 * DAY_MS)).toEqual({ retired: 1 });
  });
});

describe("truthful evidence", () => {
  it("does not inflate the account normal with an ad, a missing timestamp or repeat processing", async () => {
    const t = make();
    const posts = [
      ...Array.from({ length: 8 }, (_, i) => post(i, 100 + i)),
      post(8, 3, "#ad thanks", 99999),
      post(9, 3, "running", 3600),
      { ...post(10, 1, "", 90000), postedAt: null },
      post(11, 50, "paid partnership", 90000),
    ];
    const data = { platform: "tiktok" as const, handle: "runner", now, snapshotKey: "account.posts:runner", posts };
    const r = await t.mutation(sampler.recordAccountPage, data);
    expect(r.n).toBe(8);
    expect(r.candidates.map((p) => p.postId)).toEqual(["9"]);
    expect(await t.mutation(sampler.recordAccountPage, data)).toEqual(r);
    expect(await t.run((ctx) => ctx.db.query("observations").collect())).toHaveLength(11);
  });
  it("a small topic stays findable behind unrelated traffic, filters stale and paid examples, and counts overlapping pages once", async () => {
    const t = make(),
      id = await seed(t, "lane", { dossier: { keywords: ["running", "5k training"] } });
    const sample = {
      platform: "tiktok" as const,
      keyword: "running",
      region: "US",
      posts: [post(1, 5), post(2, 24 * 8), post(3, 4, "#sponsored"), post(4, -1)],
      now,
    };
    expect((await t.mutation(sweep.recordSearch, sample)).map((p) => p.postId)).toEqual(["1"]);
    await t.mutation(sweep.recordSearch, { ...sample, keyword: "5k training", now: now + 1000 });
    await t.mutation(sweep.recordSearch, { ...sample, region: "GB", posts: [post(5, 1)] });
    await t.run(async (ctx) => {
      for (let i = 0; i < 1501; i++)
        await ctx.db.insert("observations", {
          platform: "tiktok",
          postId: "noise" + i,
          authorHandle: "unrelated",
          url: "url",
          createTime: now,
          sampledAt: now + 2000,
          region: "US",
          ageHours: 1,
          views: 99999,
          likes: 0,
          comments: 0,
          shares: 0,
          keywords: ["makeup"],
          source: "search.tiktok",
        });
    });
    const rows = await t.run((ctx) => lanePosts(ctx, id, now + 3000, { days: 7 }));
    expect(rows).toHaveLength(1);
    expect(rows[0].postId).toBe("1");
    expect(new Set(rows[0].keywords)).toEqual(new Set(["running", "5k training"]));
    expect(rows[0].sampledAt).toBe(now + 1000);
    expect((await t.query(internal.scout.benchmarks.laneFor, { creatorId: id, now: now + 3000 })).usable).toBe(false);
  });
});
