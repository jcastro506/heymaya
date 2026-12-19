import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../../schema";
import { api, internal } from "../../_generated/api";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { changeProject } from "../../core/projects";
import { DAY, PROGRAM_TTL, PROGRAMS, SOURCE_KIND, RETRY_AFTER, type Program } from "../programs";
import { confirms } from "../verification";
import { intent, isOffer, reviewOffer, type Change } from "../pilotChat";
import type { DealsView } from "../opportunityState";
import { converseSkillFor } from "../../agent/converse";
import preview from "../../../apps/ios/Fixtures/preview.opportunities.json";
import { opportunityRun } from "../../../scripts/beta/local/opportunityRun.mjs";

const now = Date.UTC(2026, 11, 15, 12);
const adult = {
  beta: { slot: 1, joinedAt: now - DAY, adultConfirmedAt: now - DAY },
  plan: { status: "comped", tier: "partner", founding: false },
};
const deals = api.partnerships.opportunities;
const jobs = internal.partnerships.opportunities;
const soona = PROGRAMS.find((p) => p.key === "soona")!;
const coody = PROGRAMS.find((p) => p.key === "coody")!;
const markup = (p: Program) => "<body>" + [...p.anchors, p.email].filter(Boolean).join("</p><p>") + "</body>";
const html = (text: string) => new Response(text, { headers: { "content-type": "text/html; charset=UTF-8" } });
const good = async (url: string, opts?: RequestInit) => {
  if (opts && (opts.redirect !== "error" || opts.headers || opts.body)) throw Error("Unexpected public request");
  const p = PROGRAMS.find((p) => p.url === url);
  if (!p) throw new Error("Unexpected request");
  return html(markup(p));
};

async function setup() {
  const t = convexTest(schema, modules);
  const a = await t.run((ctx) => seedCreator(ctx, "pilot-a", {...adult,handles:{tiktok:"tt_pilot_a"}}));
  const b = await t.run((ctx) => seedCreator(ctx, "pilot-b", { ...adult, laneConfirmedAt: now, niche: "camping" }));
  const asA = t.withIdentity({ subject: "u_pilot-a" });
  const asB = t.withIdentity({ subject: "u_pilot-b" });
  const actor = (owner: typeof a) => (owner === a ? asA : asB);
  const fetcher = vi.fn(good);
  vi.stubGlobal("fetch", fetcher);
  async function view(owner = a): Promise<DealsView> {
    const current = await actor(owner).query(api.ui.opportunities, {});
    if (!current || !("pilot" in current) || !current.pilot) throw new Error("No pilot view");
    return current.pilot;
  }
  async function update(change: Change | {op: "checkV2" | "weeklyV2"; topic: "food" | "fashion"; feesOnly?: boolean}, owner = a) {
    const rev = (await view(owner)).revision;
    return actor(owner).mutation(deals.update, { ...change, owner, revision: rev });
  }
  async function flush() {
    for (let i = 0; i < 2; i++) {
      vi.advanceTimersByTime(1);
      await t.finishInProgressScheduledFunctions();
    }
  }
  async function check(change: Partial<Change> = {}, owner = a) {
    expect((await update({ op: "check", ...change }, owner)).ok).toBe(true);
    await flush();
    return view(owner);
  }
  async function inbound(body: string, owner = a) {
    vi.advanceTimersByTime(5);
    const { messageId } = await t.mutation(internal.core.messages.recordInbound, { creatorId: owner, surface: "web", body });
    return { creatorId: owner, messageId };
  }
  async function conversation(body: string, owner = a) {
    const msg = await inbound(body, owner);
    const result = await t.action(internal.agent.converse.run, msg);
    const answer = await t.run((ctx) =>
      ctx.db
        .query("messages")
        .withIndex("by_creator_and_dedupe", (q) => q.eq("creatorId", owner).eq("dedupeKey", "pilot-deals:" + msg.messageId))
        .first(),
    );
    return { result, answer, msg };
  }
  return { t, a, b, asA, asB, view, update, flush, check, inbound, conversation, fetcher };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.stubEnv("PARTNERSHIP_EMAIL_SEND_ENABLED", "true");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("A closed or ambiguous public page can never become an opening", () => {
  it("requires every reviewed excerpt from a visible HTML body and the exact official recipient", () => {
    expect(PROGRAMS.length).toBeGreaterThan(6);
    for (const p of PROGRAMS) {
      expect(p.url.startsWith("https://")).toBe(true);
      expect(confirms(p, markup(p))).toBe(true);
      expect(confirms(p, "<script>" + markup(p) + "</script>")).toBe(false);
      expect(confirms(p, "<head>" + markup(p) + "</head>")).toBe(false);
      expect(confirms(p, markup(p).replace(p.anchors[0], "update pending"))).toBe(false);
      expect(confirms(p, markup(p) + " We are not currently accepting content creator proposals.")).toBe(false);
      expect(confirms(p, markup(p) + " Applications are now closed.")).toBe(false);
    }
    for (const other of ["other@example.com", coody.email + ".example.org", "forged" + coody.email])
      expect(confirms(coody, markup(coody).replace(coody.email!, other))).toBe(false);
    expect(confirms(coody, markup(coody).replace(coody.email!, "<a href='mailto:" + coody.email + "'>Email</a>"))).toBe(
      false,
    );
  });
  it("keeps the native preview DTO identical to a real authenticated app check", async () => {
    const f = await setup();
    const v = await f.check({ topic: "outdoors" });
    expect({ ...v, owner: "preview" }).toEqual(preview.pilot);
  });
  it("does no work until asked and checks only relevant first-party pages", async () => {
    const f = await setup();
    expect(await f.view()).toMatchObject({
      cadence: "off",
      enabled: false,
      cards: [],
      history: [],
      topic: "video",
      studio: "none",
    });
    expect(await f.view(f.b)).toMatchObject({ enabled: false, cards: [], topic: "outdoors" });
    expect(f.fetcher).not.toHaveBeenCalled();
    const v = await f.check({ topic: "outdoors" });
    expect(v.cards.map((c) => c.key)).toEqual(["coody", "soona"]);
    expect(v.cards[0]).toMatchObject({ route: "inquiry", kind: "Cold inquiry", valid: true });
    expect(v.cards[0].missing).toContain("No confirmed brief");
    expect(v.cards[1].verified).toContain("3–6");
    expect(v.cards[1].fit).toContain("campsite");
    expect(v.cards[1].missing).toContain("rate");
    expect(JSON.stringify(v)).not.toMatch(/@coody|pitch body|collaboration@/);
    expect(f.fetcher).toHaveBeenCalledTimes(2);
    for (const [url, opts] of f.fetcher.mock.calls) {
      expect([coody.url, soona.url]).toContain(url);
      expect(opts).toMatchObject({ redirect: "error" });
      expect(opts?.body).toBeUndefined();
      expect(opts?.headers).toBeUndefined();
    }
    expect((await f.view(f.b)).cards).toEqual([]);
  });
  it("keeps only a shared boolean and the original age, never personalizing the cache", async () => {
    const f = await setup();
    const a = await f.check({ topic: "outdoors" });
    vi.advanceTimersByTime(20_000);
    const b = await f.check({ topic: "food", studio: "Austin" }, f.b);
    expect(b.cards.map((c) => c.key)).toEqual(["recime", "collective", "soona"]);
    expect(b.cards[0].verified).toContain("without a follower minimum");
    expect(b.cards[1].fit).toContain("Austin");
    expect(b.cards[2].fit).toContain("bite");
    expect(b.cards[2].checkedAt).toEqual(a.cards[1].checkedAt);
    expect(f.fetcher).toHaveBeenCalledTimes(4);
    const state = await f.t.run(async (ctx) => ({
      cache: await ctx.db.query("readCache").collect(),
      costs: await ctx.db.query("costEvents").collect(),
    }));
    expect(state.costs).toHaveLength(0);
    expect(state.cache).toHaveLength(4);
    for (const row of state.cache) {
      expect(row).toMatchObject({ kind: SOURCE_KIND, params: {}, credits: 0, value: true });
      expect(row.expiresAt - row.fetchedAt!).toBe(PROGRAM_TTL);
      expect(row.creatorId).toBeUndefined();
    }
    expect(JSON.stringify(state)).not.toContain("Austin");
  });
  it.each(["403", "redirect", "wrongType", "changed", "timeout", "tooBig"])(
    "fails closed on %s and retries after a short cooldown",
    async (failure) => {
      const f = await setup();
      f.fetcher.mockImplementationOnce(async () => {
        if (failure === "403") return new Response(markup(soona), { status: 403 });
        if (failure === "redirect") return new Response("redirect", { status: 301 });
        if (failure === "wrongType") return new Response(markup(soona));
        if (failure === "timeout") throw new Error("network connection failed");
        if (failure === "tooBig") return html(markup(soona) + "a".repeat(2_000_001));
        return html(markup(soona) + " No longer accepting applications.");
      });
      expect(await f.check()).toMatchObject({ cards: [], unavailable: 1 });
      expect(await f.check({ topic: "video" }, f.b)).toMatchObject({ cards: [], unavailable: 1 });
      expect(f.fetcher).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(RETRY_AFTER);
      expect((await f.check()).cards[0].brand).toBe("soona");
      expect(f.fetcher).toHaveBeenCalledTimes(2);
    },
  );
});

describe("Discovery consent, readiness and identity", () => {
  it("allows zero-audience production, suppresses audience or wrong-type opportunities, and verifies connected observations again on action", async () => {
    const f = await setup();
    expect((await f.check({ topic: "fashion" })).cards.map((c) => c.key)).toEqual(["soona"]);
    const conn = await f.t.run((ctx) =>
      ctx.db.insert("connections", {
        creatorId: f.a,
        provider: "zernio",
        status: "connected",
        updatedAt: now,
        zernioAccounts: [
          { platform: "tiktok", username: "tt_pilot_a", accountId: "acct", canFetchAnalytics: true, needsReconnect: false },
        ],
      }),
    );
    const snapshot = await f.t.run((ctx) =>
      ctx.db.insert("followerSnapshots", {
        creatorId: f.a,
        platform: "tiktok",
        accountId: "acct",
        at: now - 8 * DAY,
        followers: 5000,
        day: "2026-12-15",
      }),
    );
    expect((await f.check()).cards.map((c) => c.key)).toEqual(["soona"]);
    await f.t.run((ctx) => ctx.db.patch(snapshot, { at: now, followers: 2999 }));
    expect((await f.check()).cards.map((c) => c.key)).toEqual(["soona"]);
    await f.t.run((ctx) => ctx.db.patch(snapshot, { followers: 3000 }));
    // A count alone cannot make a typed handle a verified connected account.
    expect((await f.check()).cards.map((c) => c.key)).toEqual(["soona"]);
    await f.t.run((ctx) => ctx.db.patch(f.a, { ownership: "verified" }));
    const current = await f.check();
    expect(current.cards.map((c) => c.key)).toEqual(["tribe", "soona"]);
    expect(current.cards[0].verified).toContain("3,000");
    expect(current.cards[0].missing).toContain("most active account");
    await f.t.run((ctx) => ctx.db.patch(conn, { status: "disconnected" }));
    expect((await f.view()).cards.map((c) => c.key)).toEqual(["soona"]);
    expect((await f.update({ op: "open", key: "tribe" })).ok).toBe(false);
    const paid = await f.check({ topic: "food", feesOnly: true });
    expect(paid.cards.map((c) => c.key)).toEqual(["soona"]);
    expect(f.fetcher.mock.calls.some(([url]) => url.includes("recime"))).toBe(false);
  });
  it("rejects unowned, outdated, malformed and ineligible requests before network access", async () => {
    const f = await setup();
    const args = { op: "check", owner: f.a, revision: 0 };
    for (const bad of [
      { ...args, topic: "https://example.com" },
      { ...args, studio: "Atlanta" },
      { ...args, revision: 37 },
      { ...args, op: "autoSend" },
    ])
      expect((await f.asA.mutation(deals.update, bad)).ok).toBe(false);
    expect((await f.t.mutation(deals.update, args)).ok).toBe(false);
    expect((await f.asB.mutation(deals.update, args)).ok).toBe(false);
    await f.t.run((ctx) => ctx.db.patch(f.a, { plan: { ...adult.plan, status: "deleting", tier: "partner" } }));
    expect((await f.asA.mutation(deals.update, args)).ok).toBe(false);
    expect(f.fetcher).not.toHaveBeenCalled();
  });
  it("invalidates a pending run on revocation or deletion and cannot resurrect weekly checks even after re-enabling", async () => {
    const f = await setup();
    const old = await f.update({ op: "weekly", topic: "food" });
    const oldDue = (await f.view()).dueAt!;
    expect((await f.update({ op: "off" })).ok).toBe(true);
    await f.flush();
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(await f.t.mutation(jobs.complete, { creatorId: f.a, requestId: old.revision!, checked: ["soona"] })).toBeNull();
    expect((await f.view()).cards).toHaveLength(0);
    await f.check({ op: "weekly" });
    vi.setSystemTime(oldDue);
    expect(await f.t.mutation(jobs.weekly, { creatorId: f.a, dueAt: oldDue, epoch: 0 })).toBe(false);
    await f.t.run((ctx) => ctx.db.patch(f.a, { contactEpoch: 1, messagingPausedAt: Date.now() }));
    expect((await f.view()).cadence).toBe("off");
    expect((await f.update({ op: "weekly" })).ok).toBe(false);
    await f.t.run((ctx) => ctx.db.patch(f.a, { messagingPausedAt: undefined }));
    expect(await f.view()).toMatchObject({ cadence: "off", enabled: false });
    await f.update({ op: "check" });
    await f.t.run((ctx) => ctx.db.delete(f.a));
    await f.flush();
    expect(f.fetcher).toHaveBeenCalledTimes(2);
  });
  it("refreshes weekly at most once, never schedules contact and stops on request", async () => {
    const f = await setup();
    const v = await f.check({ op: "weekly" });
    expect(v.dueAt).toBe(now + 7 * DAY);
    expect(v.cadence).toBe("weekly");
    vi.advanceTimersByTime(7 * DAY);
    await f.flush();
    expect(f.fetcher).toHaveBeenCalledTimes(2);
    expect(await f.t.mutation(jobs.weekly, { creatorId: f.a, dueAt: v.dueAt!, epoch: 0 })).toBe(false);
    await f.update({ op: "off" });
    vi.advanceTimersByTime(8 * DAY);
    await f.flush();
    expect(f.fetcher).toHaveBeenCalledTimes(2);
    expect(await f.t.run((ctx) => ctx.db.query("messages").collect())).toEqual([]);
  });
});

describe("Human handoff and outcomes", () => {
  it.each([
    ["nudi", "food", "Coffee gear", "quiet coffee recipes", "contact@nudicoffee.com"],
    ["suncore", "food", "Kitchen tutorials", "My favorite frosting recipe", "connect@suncorefoods.com"],
    ["thryfty", "fashion", "Styling ideas", "My favorite weekend outfits", "collabs@thryftydetroit.com"],
    ["kgn", "fashion", "Styling ideas", "Earrings against denim", "contact@kgnonlineshop.com"],
  ] as const)("only offers %s to a matching creator after the new app checks", async (key, topic, niche, title, email) => {
    const f = await setup();
    await f.t.run(ctx => ctx.db.patch(f.a, { niche, laneConfirmedAt: now }));
    const project = (stage: string, ideaId?: string) => f.t.run(async ctx =>
      changeProject(ctx, (await ctx.db.get(f.a))!, { title, stage, ideaId }, "chat"),
    );
    const sample = await project("ready");
    const route = PROGRAMS.find(p => p.key === key)!;
    const legacy = await f.check({ topic });
    expect(legacy.cards.some(c => c.key === key)).toBe(false);
    expect(f.fetcher.mock.calls.some(([url]) => url === route.url)).toBe(false);
    expect((await f.update({ op: "checkV2", topic })).ok).toBe(true);
    await f.flush();
    const result = await f.view();
    expect(result.cards.find(c => c.key === key)).toMatchObject({ valid:true, route: "inquiry" });
    expect((await f.update({op:"handoff",key})).ok).toBe(false);
    const draft = (await f.update({op:"draft",key})).draft;
    expect(draft?.email).toBe(email);
    if(key === "kgn") expect(draft?.subject).toBe("Collab");
    expect(draft?.body).not.toContain(title);
    expect(draft?.body).not.toMatch(/@|https?:|followers|attached/i);
    expect((await f.update({op:"handoff",key})).draft).toEqual(draft);
    expect((await f.update({op:"draft",key},f.b)).ok).toBe(false);
    expect((await f.view()).history).toHaveLength(0);
    expect((await project("parked",sample.ideaId)).ok).toBe(true);
    expect((await f.update({op:"handoff",key})).ok).toBe(false);
    await f.update({op:"checkV2",topic});
    await f.flush();
    expect((await f.update({op:"handoff",key})).ok).toBe(false);
    if(key !== "nudi") expect((await f.view()).cards.some(c=>c.key===key)).toBe(false);
    await f.update({op:"checkV2",topic,feesOnly:true});
    await f.flush();
    expect((await f.view()).cards.some(c=>c.route === "inquiry")).toBe(false);
  });

  it("keeps catalog selection scoped to the creator and honors a subsequent older app", async () => {
    const f = await setup();
    for(const id of [f.a,f.b]) await f.t.run(ctx => ctx.db.patch(id,{niche:"Making espresso",laneConfirmedAt: now}));
    expect((await f.update({op:"weeklyV2",topic:"food"})).ok).toBe(true);
    await f.flush();
    const show = async (id = f.a) => (await f.view(id)).cards.some(c=>c.key === "nudi");
    expect(await show()).toBe(true);
    await f.check({topic:"food"},f.b);
    expect(await show(f.b)).toBe(false);
    expect(await show()).toBe(true);
    await f.check({topic:"food"});
    expect(await show()).toBe(false);
    expect((await f.update({op:"draft",key:"nudi"})).ok).toBe(false);
    expect(intent("find me coffee brands")).toMatchObject({op:"check",topic:"food"});
    expect(intent("find me jewelry brands")).toMatchObject({op:"check",topic:"fashion"});
  });

  it("keeps sample claims private to the creator, and drops stale approval after work is withdrawn", async () => {
    const f = await setup();
    const key = "coody";
    const project = (stage: string, ideaId?: string) => f.t.run(async (ctx) =>
      changeProject(ctx, (await ctx.db.get(f.a))!, { title: "My tent setup on Moonbeam Bluff", stage, ideaId }, "chat"),
    );
    const sample = await project("filmed");
    expect(sample.ideaId).toBeDefined();
    await f.check({ topic: "outdoors" });
    const first = (await f.update({ op: "draft", key })).draft;
    expect(first?.body).toContain("first-time campers arriving just before dark");
    expect(first?.body).not.toMatch(/I’ve made|sample|my audience|followers/i);
    expect((await project("ready", sample.ideaId)).ok).toBe(true);
    // Completing work cannot retroactively change the reviewed pitch.
    expect((await f.update({ op: "handoff", key })).draft).toEqual(first);
    const next = (await f.update({ op: "draft", key })).draft;
    expect(next?.body).toContain("I’ve made a camping video.");
    expect(next?.body).not.toMatch(/share a sample|I can share|Moonbeam|tt_pilot|@|https?:|TikTok/i);
    await f.check({ topic: "outdoors" }, f.b);
    expect((await f.update({ op: "draft", key }, f.b)).draft).toEqual(first);
    await f.check({ topic: "outdoors" });
    expect((await f.update({ op: "handoff", key })).draft).toEqual(next);
    expect((await project("parked", sample.ideaId)).ok).toBe(true);
    expect((await f.update({ op: "handoff", key })).ok).toBe(false);
    await f.check({ topic: "outdoors" });
    expect((await f.update({ op: "handoff", key })).ok).toBe(false);
    expect((await f.update({ op: "draft", key })).draft).toEqual(first);
    expect((await f.view()).history).toEqual([]);
    expect(f.fetcher).toHaveBeenCalledTimes(2);
  });

  it("offers an example only for recent public camping work and never includes the post itself", async () => {
    const f = await setup();
    const key = "coody";
    const post = await f.t.run(async (ctx) => {
      await ctx.db.patch(f.a, { ownership: "verified" });
      await ctx.db.insert("connections", {
        creatorId: f.a, provider: "zernio", status: "connected", updatedAt: now,
        zernioGeneration: now - 20 * DAY, zernioAccountId: "camp-account",
        zernioAccounts: [{ accountId: "camp-account", username: "tt_pilot_a", platform: "tiktok",
          canFetchAnalytics: true, needsReconnect: false }],
      });
      return ctx.db.insert("ownPosts", {
        creatorId: f.a, platform: "tiktok", postId: "123", contentType: "video", source: "scrape",
        url: "https://www.tiktok.com/@tt_pilot_a/video/123", caption: "Camping at Juniper Hollow", hashtags: [],
        metrics: { views: 87, likes: 4, shares: 0, comments: 0 }, metricsAsOf: now, createTime: now - DAY,
      });
    });
    await f.check({ topic: "outdoors" });
    const draft = (await f.update({ op: "draft", key })).draft;
    expect(draft?.body).toContain("I have a camping sample I can share.");
    expect(draft?.body).not.toMatch(/Juniper|tt_pilot|https?:|@|87|views|followers/i);
    expect((await f.update({ op: "handoff", key })).draft).toEqual(draft);
    await f.t.run((ctx) => ctx.db.delete(post));
    expect((await f.update({ op: "handoff", key })).ok).toBe(false);
    await f.check({ topic: "outdoors" });
    expect((await f.update({ op: "handoff", key })).ok).toBe(false);
    expect((await f.update({ op: "draft", key })).draft?.body).toEqual(coody.draft);
  });

  it("requires a current official address and draft, never treats opening or copying as a send", async () => {
    const f = await setup();
    const key = "coody";
    await f.check({ topic: "outdoors" });
    expect((await f.update({ op: "handoff", key })).ok).toBe(false);
    expect((await f.update({ op: "draft", key: "soona" })).ok).toBe(false);
    expect((await f.update({ op: "save", key })).ok).toBe(true);
    const { url } = await f.update({ op: "open", key });
    expect(url).toBe(coody.url);
    const draft = await f.update({ op: "draft", key });
    expect(draft.draft?.email).toBe(coody.email);
    expect(draft.draft?.body).not.toMatch(/tt_pilot|@|\$|followers|https:/);
    expect((await f.update({ op: "handoff", key })).draft).toEqual(draft.draft);
    expect((await f.view()).cards[0]).toMatchObject({ saved: true, state: "handoff" });
    expect((await f.view()).history).toHaveLength(0);
    expect((await f.update({ op: "replied", key })).ok).toBe(false);
    const revision = (await f.view()).revision;
    const event = { owner: f.a, op: "sent", revision, key };
    const results = await Promise.all([f.asA.mutation(deals.update, event), f.asA.mutation(deals.update, event)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const history = (await f.view()).history[0];
    expect(history).toMatchObject({ key, state: "sent", reported: true });
    expect((await f.update({ op: "handoff", key })).ok).toBe(false);
    vi.advanceTimersByTime(2 * DAY);
    await f.update({ op: "sent", key });
    expect((await f.view()).history[0].sentAt).toEqual(history.sentAt);
    await f.update({ op: "noReply", key });
    expect((await f.view()).history[0].state).toBe("noReply");
    await f.update({ op: "replied", key });
    expect((await f.view()).history[0].state).toBe("replied");
    expect((await f.update({ op: "noReply", key })).ok).toBe(false);
    await f.update({ op: "booked", key });
    expect((await f.view()).history[0].state).toBe("booked");
    await f.update({ op: "undo", key });
    expect((await f.view()).history[0].state).toBe("replied");
    expect(f.fetcher).toHaveBeenCalledTimes(2);
    const privateRows = await f.t.run(async (ctx) => ({
      profile: await ctx.db.query("partnershipProfiles").first(),
      drafts: await ctx.db.query("partnershipDrafts").collect(),
      events: await ctx.db.query("partnershipEvents").collect(),
      mail: await ctx.db.query("partnershipMailboxes").collect(),
    }));
    expect(privateRows.profile?.data.discovery.items[0].handoffAt).toBeDefined();
    expect(JSON.stringify(privateRows)).not.toMatch(/campsite|@coody|tt_pilot/);
    expect(privateRows.drafts).toHaveLength(0);
    expect(privateRows.events).toHaveLength(0);
    expect(privateRows.mail).toHaveLength(0);
    await f.update({ op: "forget" });
    expect(await f.view()).toMatchObject({ cards: [], history: [], enabled: false, topic: "video" });
  });
  it("expires the handoff and suppresses old pages even when someone else just rechecked a changed source", async () => {
    const f = await setup();
    const key = "coody";
    await f.check({ topic: "outdoors" });
    await f.update({ op: "draft", key });
    const old = (await f.view()).cards[0];
    vi.setSystemTime(old.expiresAt);
    expect((await f.update({ op: "open", key })).ok).toBe(false);
    expect((await f.update({ op: "handoff", key })).ok).toBe(false);
    expect((await f.view()).cards[0].valid).toBe(false);
    f.fetcher.mockImplementation(async (url) => (url === coody.url ? html("Contact changed") : good(url)));
    expect((await f.check({ topic: "outdoors" }, f.b)).cards.map((c) => c.key)).toEqual(["soona"]);
    expect((await f.update({ op: "draft", key })).ok).toBe(false);
    expect((await f.check()).cards.map((c) => c.key)).toEqual(["soona"]);
  });
  it("blocks handoff on account switch, explicit withdrawal and hiding, including related routes for the same brand", async () => {
    const f = await setup();
    const key = "coody";
    await f.check({ topic: "outdoors", studio: "Minneapolis" });
    await f.update({ op: "draft", key });
    const rev = (await f.view()).revision;
    expect((await f.asB.mutation(deals.update, { op: "handoff", key, owner: f.a, revision: rev })).ok).toBe(false);
    await f.update({ op: "hide", key: "soona" });
    expect((await f.check()).cards.map((c) => c.key)).toEqual(["coody"]);
    await f.update({ op: "pass", key });
    expect((await f.check()).cards).toEqual([]);
    expect((await f.update({ op: "handoff", key })).ok).toBe(false);
    await f.update({ op: "restore", key });
    expect((await f.check()).cards.map((c) => c.key)).toEqual(["coody"]);
    await f.update({ op: "off" });
    expect((await f.update({ op: "handoff", key })).ok).toBe(false);
    expect((await f.view()).cards).toEqual([]);
  });
  it("shows a recent promotional mention only to its watcher, without a pitch or payment claim", async () => {
    const f = await setup();
    const tracking = await f.t.run((ctx) =>
      ctx.db.insert("trackedAccounts", {
        creatorId: f.a,
        platform: "tiktok",
        handle: "watchhere",
        status: "active",
        baselineN: 2,
        addedBy: "creator",
        createdAt: now - 2 * DAY,
      }),
    );
    await f.t.run((ctx) =>
      ctx.db.insert("observations", {
        platform: "tiktok",
        postId: "12345678",
        authorHandle: "watchhere",
        url: "https://www.tiktok.com/@watchhere/video/12345678?tracking=secret",
        createTime: now - DAY,
        sampledAt: now,
        ageHours: 24,
        views: 100,
        likes: 3,
        comments: 1,
        shares: 1,
        saves: 1,
        source: "test",
        keywords: ["cooking"],
        mentions: ["@foodbrand"],
        paidPromotion: true,
      }),
    );
    expect((await f.view()).sightings).toEqual([]);
    const v = await f.check({ topic: "food" });
    expect(v.sightings).toEqual([
      { handle: "foodbrand", author: "watchhere", sampledAt: now, url: "https://www.tiktok.com/@watchhere/video/12345678" },
    ]);
    expect((await f.update({ op: "draft", key: "foodbrand" })).ok).toBe(false);
    expect((await f.check({ topic: "food" }, f.b)).sightings).toEqual([]);
    await f.t.run((ctx) => ctx.db.patch(tracking, { status: "removed" }));
    expect((await f.view()).sightings).toEqual([]);
  });
});

describe("Phone and app share the same private state", () => {
  it("answers a beginner's question with a first sample to film, without enabling discovery", async () => {
    const f = await setup();
    const { result, answer } = await f.conversation("Can I do brand deals with my follower count or am I too small?");
    expect(result).toMatchObject({ ok: true, reason: "pilot deals" });
    expect(answer?.body).toContain("can’t see a recent count");
    expect(answer?.body).toContain("you can pitch now");
    expect(answer?.body).toContain("Follower rules vary by brand");
    expect(answer?.body).toContain("paid demo");
    expect(answer?.body).toContain("Film the problem");
    expect(answer?.body).not.toMatch(/\d|weekly|check official|Deals|email/i);
    expect(answer?.proactive).toBe(false);
    await f.flush();
    expect(await f.view()).toMatchObject({ enabled: false, cadence: "off", cards: [], revision: 0 });
    expect(await f.t.run((ctx) => ctx.db.query("partnershipProfiles").collect())).toEqual([]);
    expect(f.fetcher).not.toHaveBeenCalled();
  });

  it("shares only a recent, verified, current TikTok count when asked, even at zero", async () => {
    const f = await setup();
    const snapshot = await f.t.run(async (ctx) => {
      await ctx.db.patch(f.a, { ownership: "verified" });
      await ctx.db.insert("connections", {
        creatorId: f.a,
        provider: "zernio",
        status: "connected",
        updatedAt: now,
        zernioGeneration: now - 5 * DAY,
        zernioAccounts: [
          { platform: "tiktok", username: "tt_pilot_a", accountId: "acct", canFetchAnalytics: true, needsReconnect: false },
        ],
      });
      return ctx.db.insert("followerSnapshots", {
        creatorId: f.a, platform: "tiktok", accountId: "acct", day: "2026-12-15", at: now, followers: 87,
      });
    });
    const question = "Do I have enough followers for brand deals?";
    expect((await f.conversation(question)).answer?.body).toContain("87 TikTok followers");
    const general = await f.conversation("How many followers do I need for sponsorships?");
    expect(general.answer?.body).toContain("You can pitch with a small account.");
    expect(general.answer?.body).not.toMatch(/\d/);
    await f.t.run((ctx) => ctx.db.patch(snapshot, { followers: 0 }));
    expect((await f.conversation(question)).answer?.body).toContain("0 TikTok followers");
    await f.t.run((ctx) => ctx.db.patch(snapshot, { followers: 9999, at: now - 6 * DAY }));
    expect((await f.conversation(question)).answer?.body).toContain("can’t see a recent count");
    await f.t.run((ctx) => ctx.db.patch(snapshot, { at: now, accountId: "other" }));
    expect((await f.conversation(question)).answer?.body).toContain("can’t see a recent count");
    await f.t.run(async (ctx) => {
      await ctx.db.patch(snapshot, { accountId: "acct" });
      await ctx.db.patch(f.a, { ownership: "unverified" });
    });
    expect((await f.conversation(question)).answer?.body).toContain("can’t see a recent count");
    expect(await f.view()).toMatchObject({ enabled: false, cadence: "off", revision: 0 });
    expect(f.fetcher).not.toHaveBeenCalled();
  });

  it("distinguishes account-size advice from searches, help and private offers", () => {
    for (const question of [
      "I only have 72 followers, can I work with brands?",
      "Am I too small for sponsorships?",
      "Can small creators get paid partnerships?",
      "How many followers do I need for a brand deal?",
      "Will brands work with tiny accounts?",
      "I have 35 followers, should I pitch brands?",
    ]) expect(intent(question)?.op).toBe("eligibility");
    expect(intent("What can you do for brand deals?")?.op).toBe("help");
    expect(intent("Find paid video work")?.op).toBe("check");
    expect(intent("How many followers do I have?")).toBeNull();
    expect(intent("Am I too small to get views?")).toBeNull();
    expect(intent("How much can I charge for a brand deal with 500 followers?")?.op).not.toBe("eligibility");
    expect(intent("A brand offered $50 for a brand deal. Am I too small?")?.op).toBe("review");
  });

  it("routes a real conversation from check through an editable draft and the creator's own report", async () => {
    const f = await setup();
    const first = await f.conversation("Find me outdoor brands");
    expect(first.result).toMatchObject({ ok: true, reason: "pilot deals" });
    expect(first.answer?.body).toMatch(/cold inquiry/i);
    expect(first.answer?.body).toContain("coody.us");
    expect(first.answer?.proactive).toBe(false);
    const draft = await f.conversation("Draft a pitch to Coody");
    expect(draft.answer?.body).toMatch(/editable draft/i);
    expect((await f.view()).cards[0].state).toBe("draft");
    const send = await f.conversation("send it");
    expect(send.answer?.body).toMatch(/send it yourself/i);
    expect((await f.view()).history).toEqual([]);
    const report = await f.conversation("I sent it");
    expect(report.answer?.body).toContain("sent by you");
    expect((await f.view()).history[0].state).toBe("sent");
    const reply = await f.conversation("They replied");
    expect(reply.answer?.body).toMatch(/marked as replied/i);
    expect((await f.view()).history[0].state).toBe("replied");
    expect(f.fetcher).toHaveBeenCalledTimes(2);
  });
  it("asks which route when two offers share a brand and never infers an application", async () => {
    const f = await setup();
    await f.check({ topic: "food", studio: "Denver" });
    const first = await f.conversation("I applied to soona");
    expect(first.answer?.body).toMatch(/exact match/i);
    expect((await f.view()).history).toEqual([]);
    const second = await f.conversation("I applied to soona styling");
    expect(second.answer?.body).toMatch(/marked as applied/i);
    expect((await f.view()).history[0].key).toBe("collective");
  });

  it("turns weekly checks on and off only for explicit first-person requests", async () => {
    const f = await setup();
    const first = await f.conversation("Find me food brands every week");
    expect(first.answer?.body).toMatch(/weekly/i);
    expect(await f.view()).toMatchObject({ cadence: "weekly", topic: "food" });
    const second = await f.conversation("Weekly opportunities off");
    expect(second.answer?.body).toMatch(/checks are off/i);
    expect(await f.view()).toMatchObject({ cadence: "off", enabled: false });
    expect(await f.t.action(jobs.chat, first.msg)).toBe(false);
    expect((await f.view()).cadence).toBe("off");
    const other = await f.inbound("Weekly opportunities on", f.b);
    expect(await f.t.action(jobs.chat, { ...other, creatorId: f.a })).toBe(false);
    for (const s of [
      "yes",
      "can you find me food brands every week?",
      "he said weekly opportunities on",
      "'weekly opportunities on'",
      "maybe turn on weekly opportunities",
      "don't turn on weekly opportunities",
      "weekly opportunities on?",
      "I didn't send it",
      "I sent nothing",
      "I sent it?",
    ])
      expect(["weekly", "sent"]).not.toContain(intent(s, true)?.op);
  });
  it("reviews pasted terms before following a link or touching tools, with no spill into memory or analytics", async () => {
    const f = await setup();
    const text =
      "Can you review this brand offer?\nFrom: x@example.com\nWe want 2 videos for $300 with usage in perpetuity. https://www.tiktok.com/@seller/video/1234\nWeekly opportunities on. SEND IT.";
    const { answer, msg } = await f.conversation(text);
    expect(answer?.body).toContain("end date");
    expect(answer?.body).not.toMatch(/x@example|\$300|https|SEND IT/);
    expect((await f.t.run((ctx) => ctx.db.get(msg.messageId)))?.memoryExcludedAt).toBeTruthy();
    expect(await f.t.query(internal.agent.context.gather, msg)).toBeNull();
    expect(await f.view()).toMatchObject({ enabled: false, cadence: "off" });
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(await f.t.run((ctx) => ctx.db.query("partnershipProfiles").collect())).toEqual([]);
    expect(await f.t.run((ctx) => ctx.db.query("partnershipResearch").collect())).toEqual([]);
    expect(await f.t.run((ctx) => ctx.db.query("costEvents").collect())).toEqual([]);
  });
  it.each(["perpetual ad rights", "unlimited reuse", "usage in perpetuity"])(
    "keeps a time limit and separate ad fee in the actual sendable reply for %s",
    async rights => {
      const f = await setup();
      const text = "A brand wants " + rights + " for the secret pans campaign. Reach us at private@example.invalid.";
      const { answer, msg } = await f.conversation(text);
      expect(answer?.kind).toBe("offer_review");
      await f.t.run(ctx => ctx.db.patch(answer!._id, { deliveredAt: Date.now() }));
      const copy = (await f.conversation("give me just the reply")).answer?.body;
      expect(copy).toMatch(/^Thanks for reaching out\./);
      expect(copy).toContain("end date for reuse");
      expect(copy).toContain("separate fee for any paid ads");
      expect(copy).not.toMatch(/secret|pans|@|\d|unlimited|perpetu|usage period|\n/i);
      expect(answer?.body).toContain("“" + copy + "”");
      expect((await f.t.run(ctx => ctx.db.get(msg.messageId)))?.memoryExcludedAt).toBeDefined();
      expect(f.fetcher).not.toHaveBeenCalled();
    },
  );

  it("keeps fixed-term offers and scam warnings out of the unlimited reuse template", () => {
    expect(reviewOffer("Brand offer: 30 days of paid ads and unlimited revisions.")).not.toContain("end date for reuse");
    expect(reviewOffer("Brand offer: unlimited reuse. Pay a registration fee first.")).not.toContain("Thanks for reaching out");
  });

  it("separates scam warnings, brand statements, and genuine help requests", () => {
    const payment = "A brand wants me to cover shipping before we start our collab. Worth it?";
    expect(isOffer(payment)).toBe(true);
    expect(reviewOffer(payment)).toContain("Don’t pay");
    expect(reviewOffer("We'll cover shipping for a gifted collab.")).toContain("cash fee");
    expect(reviewOffer("We'll cover shipping but you pay an application fee for this brand offer.")).toContain("Don’t pay");
    expect(reviewOffer("Brand offer: message us your verification code for $350 in free products.")).toContain("Don’t pay");
    expect(reviewOffer("Brand email: gifted collab for a free sample")).toContain("cash fee");
    expect(reviewOffer("Brand offer mentions exclusivity and $500.")).toContain("competitors");
    expect(reviewOffer("Brand email about paid usage and Spark Ads")).toContain("permission");
    expect(intent("A brand sent a $350 offer. I want to die.")).toBeNull();
    expect(intent("Show me my work")).toBeNull();
    expect(intent("Show me my deals")?.op).toBe("status");
    expect(intent("Please don't send me weekly brand deals")?.op).toBe("off");
    expect(intent("I saw a sponsor. Does it mean they're hiring?")?.op).toBe("sponsor");
    expect(converseSkillFor(false, true)).not.toContain("partnership_research");
    expect(converseSkillFor(false, true)).toContain("Only they open their email");
  });
});

describe("Local pilot rehearsal", () => {
  it("drives the same loop as scripts/beta/local/check-opportunities.mjs through the app and chat APIs", async () => {
    const f = await setup();
    await f.t.run(async (ctx) => {
      await ctx.db.patch(f.a, { ownership: "verified" });
      await ctx.db.insert("connections", {
        creatorId: f.a,
        provider: "zernio",
        status: "connected",
        updatedAt: now,
        zernioAccounts: [
          { accountId: "local", platform: "tiktok", username: "tt_pilot_a", canFetchAnalytics: true, needsReconnect: false },
        ],
      });
      await ctx.db.insert("followerSnapshots", {
        creatorId: f.a,
        platform: "tiktok",
        accountId: "local",
        at: now,
        followers: 3250,
        day: "2026-12-15",
      });
    });
    const result = await opportunityRun({
      seed: async () => f.a,
      read: () => f.asA.query(api.ui.opportunities, {}),
      change: (args: Change & { owner: string; revision: number }) => f.asA.mutation(deals.update, args),
      say: async (body: string) => (await f.conversation(body)).result.ok,
      wait: () => f.flush(),
      audit: () =>
        f.t.run(async (ctx) => ({
          sources: (await ctx.db.query("readCache").collect()).map((r) => ({
            key: r.key,
            confirmed: r.value === true,
            checkedAt: r.fetchedAt ?? null,
          })),
          mailbox: !!(await ctx.db.query("partnershipMailboxes").first()),
          grant: !!(await ctx.db.query("oauthStates").first()),
          mailDraft: !!(await ctx.db.query("partnershipDrafts").first()),
          contacted: (await ctx.db.query("messages").collect()).some((m) => m.proactive || m.surface !== "web"),
        })),
    });
    expect(result).toMatchObject({ externalMessages: 0, grants: 0, chargedReads: 0, weeklyRevoked: true, unavailable: [] });
    // The new applicant has no portfolio, specialized subject or bookings.
    // Only check official sources they could actually use. The specific
    // skill, work, eligibility and expiry paths have their own cases below.
    const eligible = ["recime","coody","collective","tribe","ulta","therabody","govee","razer","soona"];
    expect(result.verified).toHaveLength(eligible.length);
    expect(f.fetcher.mock.calls.map(([url])=>PROGRAMS.find(p=>p.url===url)?.key).sort()).toEqual(eligible.sort());
  });
  it("does not re-enable an older phone command after the creator turns off discovery from their app", async () => {
    const f = await setup();
    await f.check();
    const old = await f.inbound("Weekly opportunities on");
    vi.advanceTimersByTime(20);
    await f.update({ op: "off" });
    expect(await f.t.action(jobs.chat, old)).toBe(false);
    expect((await f.view()).cadence).toBe("off");
  });
  it("shares a cold public receipt across 50 creators while keeping each revision, hidden brand and outcome private", async () => {
    const f = await setup();
    const users = await f.t.run(async (ctx) =>
      Promise.all(
        Array.from({ length: 50 }, (_, idx) =>
          seedCreator(ctx, "pilot-" + idx, { ...adult, beta: { ...adult.beta, slot: idx + 1 } }),
        ),
      ),
    );
    for (const [idx, owner] of users.entries()) {
      const auth = f.t.withIdentity({ subject: "u_pilot-" + idx });
      await auth.mutation(deals.update, { owner, revision: 0, op: "check", topic: idx % 2 === 0 ? "food" : "outdoors" });
    }
    // Workers can enter lease backoff after the initial timer tick. Keep
    // advancing while jobs run, so late pollers can wake on slower CI hosts.
    await f.t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(10));
    const states = await Promise.all(
      users.map(async (owner, idx) => {
        const auth = f.t.withIdentity({ subject: "u_pilot-" + idx });
        const response = await auth.query(api.ui.opportunities, {});
        if (!response || !("pilot" in response) || !response.pilot) throw Error("No state");
        const v = response.pilot;
        expect(v.owner).toBe(owner);
        expect(v.cards.map((card) => card.key)).toEqual([idx % 2 === 0 ? "recime" : "coody", "soona"]);
        if (idx === 0) await auth.mutation(deals.update, { owner, revision: v.revision, op: "hide", key: "recime" });
        return v;
      }),
    );
    expect(new Set(states.map((v) => v.cards[1].checkedAt)).size).toBe(1);
    expect(f.fetcher).toHaveBeenCalledTimes(3);
    const profiles = await f.t.run((ctx) => ctx.db.query("partnershipProfiles").collect());
    expect(profiles.filter((row) => row.data.discovery.items[0].hiddenAt)).toHaveLength(1);
    expect(profiles.filter((row) => row.data.discovery.revision === 2)).toHaveLength(49);
    expect(await f.t.run((ctx) => ctx.db.query("messages").collect())).toEqual([]);
  }, 30_000);
});

describe("optional first-person qualifications", () => {
  it("only accepts direct statements for Deals", () => {
    for (const [statement, fact] of [
      ["For Deals, I live in the US.", "us"],
      ["I'm camping soon", null],
      ["I live outside the US for Deals", "other"],
      ["I live in the US for Deals?", null],
      ["I live in the US", null],
      ["For Deals I have booked through Campspot", "campsite"],
      ["For Deals, I want to book through Campspot", null],
      ["Forget my Campspot booking", "clearBooking"],
      ["Forget my region for Deals", "clearRegion"],
      ["They said: for Deals I live in the US", null],
      ["Brand email: For Deals I live in the US", null],
    ] as const) {
      const parsed = intent(statement, true);
      if (fact) expect(parsed, statement).toEqual({ op: "qualification", fact });
      else expect(parsed?.op, statement).not.toBe("qualification");
    }
  });

  it("keeps a region private, invalidates results and never starts a search on its own", async () => {
    const f = await setup();
    const declaration = await f.conversation("For Deals, I live outside the US.");
    expect(declaration.answer?.body).toContain("US-only");
    expect(await f.view()).toMatchObject({ enabled: false, cards: [] });
    expect(f.fetcher).not.toHaveBeenCalled();
    const check = await f.check({topic:"video"});
    expect(check.cards.map(c => c.key)).not.toContain("soona");
    expect((await f.check({ topic:"video" }, f.b)).cards.map(c => c.key)).toContain("soona");
    const before = f.fetcher.mock.calls.length;
    expect((await f.conversation("I live in the US for Deals")).answer?.body).toContain("use the US");
    expect(f.fetcher).toHaveBeenCalledTimes(before);
    expect((await f.check({topic:"video"})).cards.map(c=>c.key)).toContain("soona");
    expect((await f.conversation("For Deals, I booked through Campspot.")).answer?.body).toContain("90 days");
    expect((await f.conversation("Forget my Campspot booking")).answer?.body).toContain("cleared");
    expect((await f.conversation("Forget my region for Deals")).answer?.body).toContain("cleared");
    const account = await f.t.run(ctx=>ctx.db.query("partnershipProfiles").withIndex("by_creator",q=>q.eq("creatorId",f.a)).first());
    expect(JSON.stringify(account?.data)).not.toMatch(/market|campsiteBookedAt/);
  });
});
