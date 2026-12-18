import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { api } from "../../_generated/api";
import schema from "../../schema";
import type { FitEvidence, FitSubject } from "../fitEvidence";
import type { DealsView } from "../opportunityState";
import type { Change } from "../pilotChat";
import {
  candidates,
  DAY,
  Discovery,
  feeRoute,
  fit,
  PROGRAMS,
  routeReason,
  SOURCE_KIND,
  type Readiness,
  type Topic,
} from "../programs";
import { ADDITIONAL_FITS, ADDITIONAL_PROGRAMS } from "../reviewedRoutes";

const now = Date.UTC(2026, 11, 18, 15);
const interest = { declared: true, samples: 0, posted: 0, publicPosts: 0, onCamera: 0 };
const finished = { ...interest, declared: false, samples: 1 };
const posted = { ...finished, posted: 1 };
const visible = { ...posted, publicPosts: 1 };
const pair = { ...finished, samples: 2, onCamera: 2 };
type Example = {
  key: string;
  topic: Topic;
  subject: FitSubject;
  work: typeof interest;
  title: string;
  fee: boolean;
  facts?: Partial<FitEvidence>;
};

// Deliberately independent of the catalogue. Each row is the smallest useful
// positive case, with further constraints and counterexamples checked below.
const examples: Example[] = [
  { key: "twirl", topic: "video", subject: "product", work: finished, title: "Lamp product demo", fee: true },
  { key: "wobo", topic: "video", subject: "career", work: pair, title: "My on-camera career tips", fee: true },
  {
    key: "cogni",
    topic: "video",
    subject: "study",
    work: visible,
    title: "My flashcards",
    fee: true,
    facts: { region: "us", camera: "face" },
  },
  { key: "flipify", topic: "fashion", subject: "resale", work: visible, title: "Thrift flips", fee: true },
  { key: "tuxedo", topic: "fashion", subject: "formalwear", work: visible, title: "Wedding suit styling", fee: true },
  {
    key: "campspot",
    topic: "outdoors",
    subject: "camping",
    work: visible,
    title: "Campsite setup",
    fee: true,
    facts: { bookedCampspot: true },
  },
  { key: "pepper", topic: "food", subject: "recipe", work: interest, title: "Family recipes", fee: false },
  { key: "varlo", topic: "fitness", subject: "endurance", work: interest, title: "Cycling", fee: false },
  { key: "corsair", topic: "gaming", subject: "gaming", work: interest, title: "Gaming", fee: false },
  {
    key: "inkey",
    topic: "beauty",
    subject: "skincare",
    work: visible,
    title: "My skin care routine",
    fee: false,
    facts: { region: "us", followers: 500 },
  },
  { key: "nolan", topic: "home", subject: "interiors", work: interest, title: "Sofa styling", fee: false },
];
const program = (key: string) => PROGRAMS.find((p) => p.key === key)!;
const example = (key: string) => examples.find((e) => e.key === key)!;
const profile = (key: string, patch: Partial<FitEvidence> = {}, work?: typeof interest): Readiness => {
  const e = example(key);
  const sample = work ?? e.work;
  const evidence: FitEvidence = {
    revision: "fixture",
    region: "unknown",
    publicProfile: !!sample.publicPosts,
    samples: sample.samples,
    posted: sample.posted,
    bookedCampspot: false,
    subjects: { [e.subject]: sample },
    ...e.facts,
    ...patch,
  };
  return { paidOnly: false, dealTypes: [], excludedBrands: [], followers: evidence.followers, evidence };
};
const keys = (d: Partial<Discovery>, facts: Readiness, hints: string[] = []) =>
  candidates(Discovery.parse(d), facts, hints).map((p) => p.key);

describe("Evidence needed for each additional application", () => {
  it("has a positive and negative case for every reviewed route", () => {
    expect(examples.map((e) => e.key).sort()).toEqual(ADDITIONAL_PROGRAMS.map((p) => p.key).sort());
  });

  for (const { key, topic, subject, work, fee } of examples) {
    const p = program(key);
    const facts = profile(key);
    const source = work.posted ? "post" : work.samples ? "sample" : "interest";
    it(key + " uses a qualifying " + source + " and rejects a topic or search hit alone", () => {
      const reason = routeReason(p, facts);
      expect(reason).toMatchObject({ subject, source, angle: ADDITIONAL_FITS[key].angle });
      expect(fit(p, Discovery.parse({ topic }), facts)).toBe(reason!.why + " " + reason!.angle);
      expect(keys({ topic }, facts)).toContain(key);
      expect(keys({ topic: topic === "gaming" ? "food" : "gaming" }, facts, [key])).not.toContain(key);
      for (const invalid of [{ ...facts, evidence: undefined }, profile(key, { subjects: {} })]) {
        expect(routeReason(p, invalid)).toBeNull();
        expect(keys({ topic }, invalid, [key])).not.toContain(key);
      }
      if (source !== "interest") {
        expect(routeReason(p, profile(key, {}, interest))).toBeNull();
      } else {
        expect(routeReason(p, profile(key, {}, finished))?.source).toBe("sample");
        expect(routeReason(p, profile(key, {}, posted))?.source).toBe("post");
      }
    });

    it(key + " honors the type and both fee filters", () => {
      expect(feeRoute(p)).toBe(fee);
      expect(keys({ topic, feesOnly: true }, facts).includes(key)).toBe(fee);
      expect(keys({ topic }, { ...facts, paidOnly: true }).includes(key)).toBe(fee);
      expect(keys({ topic }, { ...facts, dealTypes: [p.type] })).toContain(key);
      expect(keys({ topic }, { ...facts, dealTypes: ["event"] }, [key])).not.toContain(key);
    });

    it(key + " respects decisions and exclusions even when found again", () => {
      for (const veto of [{ passedAt: now }, { hiddenAt: now }, { sentAt: now }, { outcome: "declined" as const }]) {
        expect(keys({ topic, items: [{ key, presentedAt: now, ...veto }] }, facts, [key])).not.toContain(key);
      }
      expect(keys({ topic, items: [{ key, presentedAt: now, savedAt: now }] }, facts)).toContain(key);
      for (const brand of [p.brand, p.key, new URL(p.url).hostname]) {
        const excludedBrands = ["  " + brand.toUpperCase() + " "];
        expect(keys({ topic }, { ...facts, excludedBrands }, [key])).not.toContain(key);
      }
    });
  }

  it("keeps a portfolio route open at zero followers and separates on-camera work from willingness", () => {
    expect(routeReason(program("twirl"), profile("twirl", { followers: 0, camera: "hands" }))?.source).toBe("sample");
    expect(routeReason(program("wobo"), profile("wobo", { followers: 0 }))?.source).toBe("sample");
    for (const camera of ["hands", "voice"] as const) {
      expect(routeReason(program("wobo"), profile("wobo", { camera }))).toBeNull();
      expect(routeReason(program("cogni"), profile("cogni", { camera }, { ...visible, onCamera: 1 }))).toBeNull();
    }
    for (const onCamera of [0, 1]) {
      expect(routeReason(program("wobo"), profile("wobo", { camera: "face" }, { ...pair, onCamera }))).toBeNull();
    }
    expect(routeReason(program("cogni"), profile("cogni", { camera: undefined }))).toBeNull();
    expect(
      routeReason(program("cogni"), profile("cogni", { camera: undefined }, { ...posted, onCamera: 1 }))?.source,
    ).toBe("post");
  });

  it("separates an application with geographic checks from a verified US requirement", () => {
    for (const key of ["twirl", "wobo", "cogni", "inkey"]) {
      expect(routeReason(program(key), profile(key, { region: "other" }))).toBeNull();
    }
    for (const key of ["cogni", "inkey"]) {
      expect(routeReason(program(key), profile(key, { region: "unknown" }))).toBeNull();
    }
    const d = { topic: "video" as const, studio: "Austin" as const };
    expect(keys(d, profile("twirl", { region: "us" }))).toEqual(
      expect.arrayContaining(["collective", "soona", "twirl"]),
    );
    expect(keys(d, profile("twirl", { region: "other" }))).toEqual([]);
  });

  it("requires a relevant post for study, resale and formalwear, even with a strong portfolio elsewhere", () => {
    for (const key of ["cogni", "flipify", "tuxedo"]) {
      expect(routeReason(program(key), profile(key, { posted: 3, publicProfile: true }, pair))).toBeNull();
    }
    const fashion = profile("flipify", { subjects: { fashion: visible } });
    expect(keys({ topic: "fashion" }, fashion, ["flipify", "tuxedo"])).toEqual(["soona"]);
  });

  it("combines a personal booking with a visible camping video", () => {
    expect(routeReason(program("campspot"), profile("campspot", { bookedCampspot: false }))).toBeNull();
    expect(routeReason(program("campspot"), profile("campspot", { publicProfile: true }, posted))).toBeNull();
  });

  it("requires skin care, a public profile and an independently checked follower threshold", () => {
    const p = program("inkey");
    expect(routeReason(p, profile("inkey", { publicProfile: false }))).toBeNull();
    for (const followers of [undefined, 0, 499]) {
      expect(routeReason(p, profile("inkey", { followers }))).toBeNull();
      expect(keys({ topic: "beauty" }, { ...profile("inkey"), followers })).not.toContain("inkey");
    }
    expect(keys({ topic: "beauty" }, profile("inkey", { followers: 500 }))).toContain("inkey");
  });

  it("a weak search hint can break a tie without outweighing completed work", () => {
    const facts = profile("twirl", {
      region: "us",
      publicProfile: true,
      posted: 1,
      subjects: { product: finished, career: pair, study: { ...visible, onCamera: 1 } },
    });
    const ranked = keys({ topic: "video" }, facts, ["wobo", "not-a-route"]);
    expect(ranked.slice(0, 3)).toEqual(["cogni", "wobo", "twirl"]);
    expect(ranked).not.toContain("not-a-route");
  });
});

const privateFields = /private-account|personal-notes|tt_skill|postId|"proof"|"evidence"|promotionChangedAt/;
const adult = {
  beta: { slot: 1, joinedAt: now - DAY, adultConfirmedAt: now - DAY },
  plan: { status: "comped", tier: "partner", founding: false },
};

async function setup(key: string) {
  const e = example(key);
  const title = "personal-notes " + e.title;
  const t = convexTest(schema, modules);
  const owner = await t.run((ctx) =>
    seedCreator(ctx, "skill", {
      ...adult,
      ownership: e.work.posted ? "verified" : "unverified",
      niche: e.work.declared ? title : e.facts?.bookedCampspot ? "I booked a campsite through Campspot" : "",
      laneConfirmedAt: now,
    }),
  );
  const user = t.withIdentity({ subject: "u_skill" });
  if (e.facts?.camera) {
    expect(await user.mutation(api.core.preferences.setFilming, { camera: e.facts.camera, revision: 0 })).toMatchObject(
      { ok: true },
    );
  }
  // Region is a creator preference, not inferred from timezone or content.
  if (e.facts?.region === "us") {
    await t.run((ctx) =>
      ctx.db.insert("partnershipProfiles", { creatorId: owner, data: { region: "US" }, updatedAt: now }),
    );
  }
  const linked = e.work.posted
    ? await t.run(async (ctx) => {
        const accountId = "private-account";
        const conn = await ctx.db.insert("connections", {
          creatorId: owner,
          provider: "zernio",
          status: "connected",
          zernioGeneration: now - 8 * DAY,
          zernioAccountId: accountId,
          updatedAt: now,
          zernioAccounts: [
            { platform: "tiktok", accountId, username: "tt_skill", canFetchAnalytics: true, needsReconnect: false },
          ],
        });
        const post = await ctx.db.insert("ownPosts", {
          creatorId: owner,
          platform: "tiktok",
          postId: "104",
          url: "https://www.tiktok.com/@tt_skill/video/104",
          contentType: "video",
          source: "scrape",
          caption: title,
          hashtags: [],
          metrics: { views: 789, likes: 2, shares: 0, comments: 1 },
          createTime: now - 2 * DAY,
          metricsAsOf: now,
        });
        return { conn, post };
      })
    : null;
  const followers = e.facts?.followers;
  const snapshot =
    followers === undefined
      ? undefined
      : await t.run((ctx) =>
          ctx.db.insert("followerSnapshots", {
            creatorId: owner,
            platform: "tiktok",
            accountId: "private-account",
            day: "2026-12-18",
            at: now,
            followers,
          }),
        );
  async function ready(title: string) {
    const result = await user.mutation(api.ui.project, { title, stage: "ready" });
    if (!result.ok || !result.ideaId) throw Error("Expected a finished creator project");
    return result.ideaId;
  }
  const ideaId = !e.work.posted && e.work.samples ? await ready(title) : undefined;
  if (e.work.samples === 2) await ready("Speaking to camera about job interviews");

  async function view(): Promise<DealsView> {
    const response = await user.query(api.ui.opportunities, {});
    if (!response || !("pilot" in response) || !response.pilot) throw Error("Missing authenticated Deals view");
    return response.pilot;
  }
  const update = async (action: Change, revision?: number) =>
    user.mutation(api.partnerships.opportunities.update, {
      owner,
      revision: revision ?? (await view()).revision,
      ...action,
    });
  const request = async () =>
    expect(await update({ op: "check", topic: e.topic, feesOnly: e.fee })).toMatchObject({ ok: true });
  async function flush() {
    for (let i = 0; i < 2; i++) {
      vi.advanceTimersByTime(1);
      await t.finishInProgressScheduledFunctions();
    }
  }
  async function check() {
    await request();
    await flush();
    return view();
  }
  async function blocked(revision: number) {
    const v = await view();
    // A stale client revision could hide a missing evidence check.
    expect(v.revision).toBe(revision);
    expect(v.cards.map((c) => c.key)).not.toContain(key);
    for (const op of ["open", "save"] as const) {
      const result = await update({ op, key }, revision);
      expect(result.ok).toBe(false);
      expect(result).not.toHaveProperty("url");
      expect(result).not.toHaveProperty("draft");
    }
  }
  return { t, user, owner, linked, ideaId, snapshot, view, update, request, flush, check, blocked };
}

describe("From authenticated Deals check to on-device application", () => {
  let duringFetch: ((key: string) => Promise<void>) | undefined;
  const publicPages = vi.fn(async (url: string, opts?: RequestInit) => {
    const p = PROGRAMS.find((p) => p.url === url);
    if (!p || opts?.redirect !== "error" || opts.headers || opts.body) throw Error("Unexpected external request");
    await duringFetch?.(p.key);
    const body = [...p.anchors, p.email].filter(Boolean).join("</p><p>");
    return new Response("<body><p>" + body + "</p></body>", {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  });
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    vi.stubEnv("PARTNERSHIP_TOPIC_SEARCH_ENABLED", undefined);
    vi.stubEnv("EVAL_FAKES", "1");
    vi.stubEnv("OPENROUTER_API_KEY", undefined);
    duringFetch = undefined;
    publicPages.mockClear();
    vi.stubGlobal("fetch", publicPages);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.clearAllTimers();
    vi.useRealTimers();
    // Even a provider failure caught by the action must fail these tests.
    for (const [url, opts] of publicPages.mock.calls) {
      expect(PROGRAMS.some((p) => p.url === url)).toBe(true);
      expect(opts).toMatchObject({ redirect: "error" });
      expect(opts?.headers).toBeUndefined();
      expect(opts?.body).toBeUndefined();
    }
  });

  for (const { key, topic, fee } of examples) {
    it(key + " rechecks its evidence, shows a grounded reason and opens only the official application", async () => {
      const f = await setup(key);
      const p = program(key);
      expect(await f.view()).toMatchObject({ enabled: false, cards: [] });
      expect(publicPages).not.toHaveBeenCalled();
      const v = await f.check();
      expect(v).toMatchObject({ topic, feesOnly: fee, enabled: true, pendingUntil: null });
      const card = v.cards.find((c) => c.key === key);
      expect(card).toMatchObject({
        valid: true,
        state: "new",
        fit: fit(p, Discovery.parse({ topic }), profile(key)),
        source: new URL(p.url).hostname.replace(/^www\./, ""),
        route: "application",
      });
      expect(JSON.stringify(v)).not.toMatch(privateFields);
      const cache = await f.t.run((ctx) => ctx.db.query("readCache").collect());
      expect(cache).toContainEqual(expect.objectContaining({ key, kind: SOURCE_KIND, value: true, params: {} }));
      expect(JSON.stringify(cache)).not.toMatch(privateFields);
      expect(await f.update({ op: "save", key })).toMatchObject({ ok: true });
      expect(await f.update({ op: "open", key })).toMatchObject({ ok: true, url: p.url });
      const draft = await f.update({ op: "draft", key });
      expect(draft.ok).toBe(false);
      expect(draft).not.toHaveProperty("draft");
      expect(publicPages.mock.calls.filter(([url]) => url === p.url)).toHaveLength(1);
    });
  }

  it("changing a finished project back to in progress withdraws the match until a fresh check", async () => {
    const key = "twirl";
    const f = await setup(key);
    const { revision } = await f.check();
    expect(await f.user.mutation(api.ui.project, { ideaId: f.ideaId!, stage: "editing" })).toMatchObject({
      ok: true,
      changed: true,
    });
    await f.blocked(revision);
    expect(await f.user.mutation(api.ui.project, { ideaId: f.ideaId!, stage: "ready" })).toMatchObject({
      ok: true,
      changed: true,
    });
    await f.blocked(revision);
    expect((await f.check()).cards.map((c) => c.key)).toContain(key);
    // Rebuild private eligibility while sharing only a still-current public page receipt.
    expect(publicPages.mock.calls.filter(([url]) => url === program(key).url)).toHaveLength(1);
  });

  it("withdrawing a sample before the scheduled check skips that brand’s page", async () => {
    const f = await setup("twirl");
    await f.request();
    expect(await f.user.mutation(api.ui.project, { ideaId: f.ideaId!, stage: "filmed" })).toMatchObject({
      ok: true,
      changed: true,
    });
    await f.flush();
    expect(publicPages.mock.calls.map(([url]) => url)).not.toContain(program("twirl").url);
    expect((await f.view()).cards.map((c) => c.key)).not.toContain("twirl");
  });

  it("does not publish a match if the grant is revoked while the public check is in flight", async () => {
    const key = "flipify";
    const f = await setup(key);
    duringFetch = async (route) => {
      if (route === key) await f.t.run((ctx) => ctx.db.patch(f.linked!.conn, { status: "disconnected" }));
    };
    const v = await f.check();
    expect(publicPages.mock.calls.map(([url]) => url)).toContain(program(key).url);
    const receipts = await f.t.run((ctx) => ctx.db.query("readCache").collect());
    expect(receipts).toContainEqual(expect.objectContaining({ key, kind: SOURCE_KIND, value: true }));
    expect(v.pendingUntil).toBeNull();
    await f.blocked(v.revision);
    // The now-successful shared receipt cannot turn into a private match after reconnection.
    await f.t.run((ctx) => ctx.db.patch(f.linked!.conn, { status: "connected" }));
    await f.blocked(v.revision);
    expect((await f.check()).cards.map((c) => c.key)).toContain(key);
  });

  it("rechecks camera preferences before opening a two-sample route", async () => {
    const f = await setup("wobo");
    const { revision } = await f.check();
    expect(await f.user.mutation(api.core.preferences.setFilming, { camera: "hands", revision: 0 })).toMatchObject({
      ok: true,
    });
    await f.blocked(revision);
    expect((await f.check()).cards.map((c) => c.key)).not.toContain("wobo");
  });

  it("a promotion correction revokes a saved match and undo still requires a new check", async () => {
    const key = "flipify";
    const f = await setup(key);
    const id = f.linked!.post;
    await f.check();
    expect(await f.update({ op: "save", key })).toMatchObject({ ok: true });
    const { revision } = await f.view();
    expect(await f.user.mutation(api.core.learning.promotion, { id, on: true, revision: 0 })).toMatchObject({
      ok: true,
    });
    await f.blocked(revision);
    const changed = await f.t.run(async (ctx) => (await ctx.db.get(id))!.promotionChangedAt!);
    expect(await f.user.mutation(api.core.learning.promotion, { id, on: false, revision: changed })).toMatchObject({
      ok: true,
    });
    await f.blocked(revision);
    expect((await f.check()).cards).toContainEqual(expect.objectContaining({ key, saved: true, valid: true }));
    expect(await f.update({ op: "open", key })).toMatchObject({ ok: true, url: program(key).url });
  });

  it("reconnecting the same TikTok account still requires a fresh match, and disconnecting removes it", async () => {
    const f = await setup("tuxedo");
    const { revision } = await f.check();
    await f.t.run((ctx) => ctx.db.patch(f.linked!.conn, { zernioGeneration: now - DAY }));
    await f.blocked(revision);
    const next = await f.check();
    expect(next.cards.map((c) => c.key)).toContain("tuxedo");
    await f.t.run((ctx) => ctx.db.patch(f.linked!.conn, { status: "disconnected" }));
    await f.blocked(next.revision);
    expect((await f.check()).cards.map((c) => c.key)).not.toContain("tuxedo");
  });

  it("a lower connected count revokes access even if the public program has not changed", async () => {
    const f = await setup("inkey");
    const { revision } = await f.check();
    await f.t.run((ctx) => ctx.db.patch(f.snapshot!, { followers: 499 }));
    await f.blocked(revision);
    expect((await f.check()).cards.map((c) => c.key)).not.toContain("inkey");
  });

  it("a public observation expiring during the day invalidates the unexpired application", async () => {
    const f = await setup("campspot");
    await f.t.run((ctx) =>
      ctx.db.patch(f.linked!.post, { createTime: now - 8 * DAY, metricsAsOf: now - 7 * DAY + 1000 }),
    );
    const v = await f.check();
    expect(v.cards.map((c) => c.key)).toContain("campspot");
    vi.advanceTimersByTime(1000);
    await f.blocked(v.revision);
  });

  it("a discovery region is not evidence of US eligibility", async () => {
    const f = await setup("cogni");
    await f.t.run(async (ctx) => {
      await ctx.db.patch(f.owner, { discoveryRegion: "US", timezone: "America/New_York" });
      const profile = await ctx.db.query("partnershipProfiles").unique();
      await ctx.db.patch(profile!._id, { data: {} });
    });
    expect((await f.check()).cards.map((c) => c.key)).not.toContain("cogni");
    expect(publicPages.mock.calls.map(([url]) => url)).not.toContain(program("cogni").url);
  });

  it("checks the contact epoch on action and suppresses queued work when permission ends", async () => {
    const f = await setup("nolan");
    await f.check();
    await f.request();
    const { revision } = await f.view();
    publicPages.mockClear();
    await f.t.run((ctx) => ctx.db.patch(f.owner, { contactEpoch: 1, messagingPausedAt: Date.now() }));
    await f.flush();
    expect(publicPages).not.toHaveBeenCalled();
    expect(await f.view()).toMatchObject({ enabled: false, cards: [] });
    await f.blocked(revision);
  });

  it("turning off Deals with a request pending performs no checks", async () => {
    const f = await setup("pepper");
    await f.request();
    expect(await f.update({ op: "off" })).toMatchObject({ ok: true });
    await f.flush();
    expect(publicPages).not.toHaveBeenCalled();
    expect(await f.view()).toMatchObject({ enabled: false, cards: [], pendingUntil: null });
    expect(await f.t.run((ctx) => ctx.db.query("readCache").collect())).toEqual([]);
  });

  for (const op of ["hide", "pass", "declined"] as const) {
    it(op + " persists when the same public route is checked again", async () => {
      const key = "corsair";
      const f = await setup(key);
      await f.check();
      if (op === "declined") expect(await f.update({ op: "sent", key })).toMatchObject({ ok: true });
      expect(await f.update({ op, key })).toMatchObject({ ok: true });
      const v = await f.check();
      expect(v.history.map((h) => h.key)).toContain(key);
      await f.blocked(v.revision);
      if (op !== "declined") {
        expect(await f.update({ op: "restore", key })).toMatchObject({ ok: true });
        expect((await f.check()).cards.map((c) => c.key)).toContain(key);
      }
    });
  }

  it("a second creator with the same topic never inherits someone else’s private match", async () => {
    const key = "twirl";
    const f = await setup(key);
    const v = await f.check();
    expect(v.cards.map((c) => c.key)).toContain(key);
    const second = await f.t.run((ctx) =>
      seedCreator(ctx, "other", { ...adult, niche: "Product demos", laneConfirmedAt: now }),
    );
    const other = f.t.withIdentity({ subject: "u_other" });
    const update = api.partnerships.opportunities.update;
    expect(await other.mutation(update, { owner: f.owner, op: "open", key, revision: v.revision })).toMatchObject({
      ok: false,
    });
    expect(await other.mutation(update, { owner: second, op: "check", topic: "video", revision: 0 })).toMatchObject({
      ok: true,
    });
    await f.flush();
    const result = await other.query(api.ui.opportunities, {});
    if (!result || !("pilot" in result) || !result.pilot) throw Error("No second creator view");
    expect(result.pilot.cards.map((c) => c.key)).not.toContain(key);
    const action = await other.mutation(update, { op: "open", owner: second, key, revision: result.pilot.revision });
    expect(action.ok).toBe(false);
    expect(action).not.toHaveProperty("url");
  });
});
