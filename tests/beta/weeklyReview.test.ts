/** Exercise the actual scheduler, weekly job, ledger and contact checks.
 * The only provider is a local OpenRouter stub. No real phone transport. */
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../../convex/schema";
import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import type { OpenRouterRequest, OpenRouterResult } from "../../convex/integrations/openrouter/client";
import { splitParts } from "../../convex/core/envelope";
import { pilotWeeklyHold } from "../../convex/review/weekly";
import { modules } from "../_modules";
import { seedCreator } from "../lib/creatorRow";

const provider = vi.hoisted(() => vi.fn<(request: OpenRouterRequest) => Promise<OpenRouterResult>>());
vi.mock("../../convex/integrations/openrouter/client", () => ({ callOpenRouter: provider }));
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SUNDAY = Date.UTC(2026, 10, 1, 16, 35); // US daylight saving change, 11:35 New York
const JOINED = SUNDAY - 18 * DAY;
const PHONE = "+12025550123";
const PRIVATE = "PRIVATE_CORMORANT";
const usage = { promptTokens: 200, completionTokens: 8, costUsd: 0.00002, cachedTokens: 0 };
const allow: OpenRouterResult = { ok: true, content: '{"ok":true}', usage };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(SUNDAY);
  vi.stubEnv("MODEL_FAKE", "0");
  vi.stubEnv("OPENROUTER_API_KEY", "");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network access"); }));
  provider.mockReset().mockResolvedValue(allow);
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllTimers();
  vi.useRealTimers();
});

async function setup() {
  const t = convexTest(schema, modules);
  const creatorId = await t.run(ctx => seedCreator(ctx, "editor", {
    createdAt: JOINED, beta: { slot: 1, adultConfirmedAt: JOINED, joinedAt: JOINED },
    timezone: "America/New_York", channel: { kind: "imessage", paired: true, pairedAt: JOINED },
    phone: PHONE, phoneVerifiedAt: JOINED, messageConsentAt: JOINED, plan: { status: "comped", founding: true },
    creativePrefs: { camera: "hands", minutes: 10, updatedAt: JOINED },
    dossier: { summary: PRIVATE }, notes: [{ id: "secret", kind: "fact", text: PRIVATE, at: JOINED }],
  }));
  const inbound = (body: string, ts = Date.now() - DAY) => t.run(ctx =>
    ctx.db.insert("messages", { creatorId, direction: "in", kind: "inbound", surface: "imessage", ts, body }));
  const source = await inbound("I have my clips " + PRIVATE);
  const patch = (values: Partial<Doc<"creators">>) => t.run(ctx => ctx.db.patch(creatorId, values));
  const project = (owner = creatorId) => t.run(ctx => ctx.db.insert("ideas", {
    creatorId: owner, status: "hearted", fit: "yes", fitWhy: PRIVATE, evidenceLinks: [],
    version: { hook: PRIVATE }, messageText: PRIVATE, produced: { skillVersion: "test", thresholdsVersion: "test", model: "test" },
    createdAt: JOINED, effort: { camera: "hands", minutes: 10 },
    features: { format: "routine", topics: ["coffee"], tone: "dry", lengthBucket: "15-30", sound: "none", source: "test" },
    project: { stage: "editing", startedAt: JOINED, filmedAt: SUNDAY - 5 * DAY, changedAt: SUNDAY - 2 * DAY, blocker: "opening" },
  }));
  const reviews = () => t.run(ctx => ctx.db.query("messages").withIndex("by_creator_direction_kind", q =>
    q.eq("creatorId", creatorId).eq("direction", "out").eq("kind", "review")).collect());
  const check = (m: Doc<"messages">) => t.run(async ctx => pilotWeeklyHold(ctx, (await ctx.db.get(creatorId))!, m, Date.now()));
  const run = () => t.action(internal.review.weekly.run, { creatorId });
  const rule = (verbatim: string) => t.run(ctx => ctx.db.insert("directives", {
    creatorId, source: "settings", kind: "correction", verbatim, createdAt: Date.now(), active: true,
  }));
  return { t, creatorId, patch, project, run, reviews, inbound, source, rule, check };
}

async function audience() {
  const env = await setup();
  const { t, creatorId, patch } = env;
  await patch({ ownership: "verified" });
  const connection = await t.run(ctx => ctx.db.insert("connections", {
    creatorId, provider: "zernio", status: "connected", zernioAccountId: "owner-a", zernioGeneration: 2,
    zernioAccounts: [{ accountId: "owner-a", platform: "tiktok", username: "tt_editor", canFetchAnalytics: true, needsReconnect: false }],
    updatedAt: JOINED,
  }));
  const report = {
    accountId: "owner-a", asOf: SUNDAY - HOUR, syncStatus: "synced", views: 2500, reach: 1000,
    likes: 50, comments: 6, shares: 10, saves: null, impressions: null, clicks: null, follows: null,
    avgWatchMs: null, totalWatchMs: null, skipRatePct: null, durationSec: 17, retentionAt3s: 0.41, completionRate: 0.18,
  };
  const add = (n: number, overrides: Partial<Doc<"ownPosts">> = {}) => t.run(ctx => {
    const postId = "74000000000000000" + n;
    return ctx.db.insert("ownPosts", {
      creatorId, postId, platform: "tiktok", source: "zernio", contentType: "video",
      url: "https://www.tiktok.com/@tt_editor/video/" + postId, caption: PRIVATE, hashtags: [],
      createTime: SUNDAY - (n + 2) * DAY, metricsAsOf: SUNDAY, multiple: n === 1 ? 5 : 0.2,
      metrics: { views: 2500, likes: 50, comments: 6, shares: 10 }, connected: report, ...overrides,
    });
  });
  const first = await add(1);
  const second = await add(2);
  return { ...env, connection, report, first, second, add };
}

describe("one earned weekly message", () => {
  it("offers a private change to the actual blocker without account data, new plans or a question", async () => {
    const { t, creatorId, project, run, reviews, check } = await setup();
    await project();
    const due = (now: number) => t.query(internal.review.weekly.dueForReview, { now });
    expect(await due(SUNDAY)).toEqual([creatorId]);
    expect(await run()).toEqual({ sent: true });
    expect(await due(SUNDAY)).toEqual([]);
    const messages = await reviews();
    expect(messages).toHaveLength(1);
    const m = messages[0];
    expect(m).toMatchObject({ proactive: true, kind: "review", surface: "imessage" });
    expect(m.body).toMatch(/opening.+first second/);
    expect(m.body).not.toMatch(/views|post|[?\n]/i);
    expect(m.body.length).toBeLessThanOrEqual(160);
    expect(splitParts(m.body)).toEqual([m.body]);
    expect(await check(m)).toBeNull();
    expect(await t.mutation(internal.core.messages.beforePart, { messageId: m._id, phone: PHONE, partial: false })).toBeNull();
    const [c, charges, budgets, markers, jobs] = await t.run(async ctx => Promise.all([
      ctx.db.get(creatorId), ctx.db.query("costEvents").collect(), ctx.db.query("budgets").collect(),
      ctx.db.query("readCache").collect(), ctx.db.query("jobs").collect(),
    ]));
    expect(c?.experiments).toEqual([]);
    expect(c?.attentionStarts).toHaveLength(1);
    expect(charges).toMatchObject([{ creatorId, kind: expect.stringMatching(/^weekly_review_screen:/), costUsd: usage.costUsd }]);
    expect(budgets).toMatchObject([{ creatorId, messages: 1, screenerTokens: 208 }]);
    expect(jobs.map(j => j.kind)).toEqual(["deliver_message"]);
    expect(markers).toMatchObject([{ creatorId, expiresAt: SUNDAY + DAY, params: {} }]);
    expect(markers[0].value).toBeUndefined();
    expect(provider).toHaveBeenCalledOnce();
    const prompt = JSON.stringify(provider.mock.calls[0][0].messages);
    for (const value of [PRIVATE, PHONE, "editor@example.com", creatorId]) {
      expect(prompt).not.toContain(value);
      expect(m.body).not.toContain(value);
    }
    expect(JSON.stringify(markers)).not.toContain(PRIVATE);
  });

  it("compares like-for-like settled reports and keeps the strongest creative action separate from views", async () => {
    const { t, creatorId, run, reviews, check } = await audience();
    expect(await run()).toEqual({ sent: true });
    const [m] = await reviews();
    expect(m.body).toMatch(/two.+half.+3 seconds/);
    expect(m.body).not.toMatch(/views|viral|hit|flop|because|[?\n]/i);
    expect(m.body).not.toContain(PRIVATE);
    expect(await check(m)).toBeNull();
    expect(await t.query(internal.review.weekly.inputs, { creatorId, now: SUNDAY })).toBeNull();
    expect(await t.query(internal.review.weekly.recentWords, { creatorId, since: JOINED })).toEqual([]);
  });

  it("picks an earlier ending only with measured finishes on every comparable video", async () => {
    const { t, first, second, report, run, reviews } = await audience();
    for (const id of [first, second]) {
      await t.run(ctx => ctx.db.patch(id, { connected: { ...report, retentionAt3s: 0.75 } }));
    }
    expect(await run()).toEqual({ sent: true });
    expect((await reviews())[0].body).toMatch(/earlier|sooner/);
  });
});

describe("permission, timing and restraint", () => {
  it.each([
    ["only when asked", { attentionPace: "asked" }],
    ["no weekly plans", { weekPlansOffAt: JOINED }],
    ["pause", { messagingPausedAt: SUNDAY - HOUR }],
    ["taking care", { careUntil: SUNDAY + DAY }],
    ["no consent", { messageConsentAt: undefined }],
    ["no phone", { phoneVerifiedAt: undefined }],
    ["same week re-pair", { channel: { kind: "imessage", paired: true, pairedAt: SUNDAY - 2 * DAY } }],
    ["bad phone health", { channel: { kind: "imessage", paired: true, pairedAt: JOINED, health: "CRITICAL" } }],
    ["STOP", { channel: { kind: "imessage", paired: true, pairedAt: JOINED, optedOutAt: SUNDAY - DAY } }],
    ["contact change", { contactEpoch: 3 }],
    ["quiet hours", { quietHours: { start: "09:00", end: "13:00" } }],
    ["on hold", { hushedAt: SUNDAY - HOUR }],
    ["wrong day", { timezone: "Asia/Tokyo" }],
    ["ineligible account", { plan: { status: "past_due", founding: true } }],
    ["wrong camera", { creativePrefs: { camera: "face", minutes: 10, updatedAt: SUNDAY } }],
    ["editing declined", { noEditBlock: true }],
    ["disliked format", { affinities: [{ key: "format:routine", score: -3, kind: "format", n: 3, updatedAt: SUNDAY }] }],
  ] as [string, Partial<Doc<"creators">>][])("does no provider work with %s", async (_, change) => {
    const { project, patch, run, reviews } = await setup();
    await project();
    await patch(change);
    expect(await run()).toMatchObject({ sent: false });
    expect(await reviews()).toEqual([]);
    expect(provider).not.toHaveBeenCalled();
  });

  it("needs fresh work and conversational participation from the current person, not just a save or silence", async () => {
    const { t, creatorId, project, run, source, inbound } = await setup();
    expect(await run()).toMatchObject({ sent: false });
    const other = await t.run(ctx => seedCreator(ctx, "different"));
    await project(other);
    expect(await run()).toMatchObject({ sent: false });
    await project();
    await t.run(ctx => ctx.db.patch(source, { memoryExcludedAt: SUNDAY }));
    expect(await run()).toMatchObject({ sent: false });
    const second = await inbound("I wrote before I changed my mind");
    await t.run(ctx => ctx.db.patch(second, { withdrawnAt: SUNDAY }));
    expect(await run()).toMatchObject({ sent: false });
    await inbound("no response needed", SUNDAY - 5 * HOUR);
    expect(await run()).toMatchObject({ sent: false });
    await inbound("I finished my coffee", SUNDAY - 3 * HOUR);
    await t.run(ctx => ctx.db.insert("messages", { creatorId, surface: "imessage", direction: "out", kind: "scout",
      ts: SUNDAY - 2 * HOUR, proactive: true, body: "Previous idea" }));
    expect(await run()).toMatchObject({ sent: false });
    expect(provider).not.toHaveBeenCalled();
  });

  it("stays quiet while they are cooling or asking for space, even with good posts", async () => {
    const { t, creatorId, run } = await audience();
    await t.run(async ctx => {
      for (const kind of ["thumbs_down", "notme"]) await ctx.db.insert("tasteEvents", {
        creatorId, at: SUNDAY - 3 * HOUR, kind, features: ["format:skit"], weight: -2,
      });
    });
    expect(await run()).toMatchObject({ sent: false });
    expect(provider).not.toHaveBeenCalled();
  });

  it("prioritizes an unfinished project over numbers and does not replace a rejected idea with a report", async () => {
    const { t, creatorId, project, run, reviews } = await audience();
    const id = await project();
    await t.run(ctx => ctx.db.insert("tasteEvents", { creatorId, ideaId: id, kind: "thumbs_down", weight: -1.5, at: SUNDAY - DAY, features: [] }));
    expect(await run()).toMatchObject({ sent: false });
    expect(await reviews()).toEqual([]);
    expect(provider).not.toHaveBeenCalled();
  });

  it("honors an active correction and sees its removal without using obsolete memory", async () => {
    const { t, creatorId, rule, run } = await audience();
    const correction = await rule("I’m not chasing views. Skip analytics, please.");
    expect(await run()).toMatchObject({ sent: false });
    expect(provider).not.toHaveBeenCalled();
    await t.run(async ctx => {
      await ctx.db.patch(correction, { active: false });
      const old = await ctx.db.insert("messages", {
        creatorId, direction: "in", surface: "imessage", kind: "inbound", body: "No weekly reviews",
        memoryExcludedAt: SUNDAY, ts: SUNDAY - 3 * DAY,
      });
      await ctx.db.insert("directives", { creatorId, kind: "correction", active: true, createdAt: JOINED,
        sourceMessageId: old, verbatim: "No weekly reviews" });
    });
    expect(await run()).toEqual({ sent: true });
    expect(JSON.stringify(provider.mock.calls)).not.toContain("No weekly reviews");
  });

  it("rechecks pace and spending before any model work", async () => {
    const { t, creatorId, project, run } = await setup();
    await project();
    await t.mutation(internal.core.attention.setPilotOutreach, { enabled: false });
    expect(await run()).toMatchObject({ sent: false });
    await t.mutation(internal.core.attention.setPilotOutreach, { enabled: true });
    await t.mutation(internal.core.budgets.bump, { creatorId, kind: "screener", usd: 10 });
    expect(await run()).toMatchObject({ sent: false });
    expect(provider).not.toHaveBeenCalled();
  });

  it("measures the day and the five-day minimum on a re-pair across a DST weekend", async () => {
    const { t, creatorId, patch, project, run } = await setup();
    await project();
    const due = (now: number) => t.query(internal.review.weekly.dueForReview, { now });
    expect(await due(Date.UTC(2026, 10, 1, 13, 59))).toEqual([]);
    expect(await due(Date.UTC(2026, 10, 1, 14))).toEqual([creatorId]);
    expect(await due(Date.UTC(2026, 10, 2, 1))).toEqual([]);
    await patch({ channel: { kind: "imessage", paired: true, pairedAt: SUNDAY - 5 * DAY + 1 } });
    expect(await run()).toMatchObject({ sent: false });
    vi.setSystemTime(SUNDAY + 1);
    expect(await run()).toEqual({ sent: true });
  });
});

describe("an audience result is a separate observation", () => {
  it.each(["stale", "too early", "missing", "foreign account", "owner mismatch", "URL mismatch", "duplicate",
    "low sample", "longer cut", "unsupported completion", "promoted", "counterexample", "unverified",
    "disconnecting", "removed", "new post only", "photo", "synthetic single"] as const)("holds %s", async scenario => {
    const { t, first, second, report, connection, patch, run, reviews, add } = await audience();
    const change = (values: Partial<Doc<"ownPosts">>) => t.run(ctx => ctx.db.patch(first, values));
    switch (scenario) {
      case "stale": await change({ connected: { ...report, asOf: SUNDAY - 49 * HOUR } }); break;
      case "too early": await change({ connected: { ...report, asOf: SUNDAY - DAY - 1 } }); break;
      case "missing": await change({ connected: { ...report, retentionAt3s: null } }); break;
      case "foreign account": await change({ connected: { ...report, accountId: "other" } }); break;
      case "owner mismatch": await patch({ handles: { tiktok: "wrong_name" } }); break;
      case "URL mismatch": await change({ url: "https://www.tiktok.com/@other/video/740000000000000001" }); break;
      case "duplicate": await add(1); break;
      case "low sample": await change({ connected: { ...report, views: 99 } }); break;
      case "longer cut": await change({ connected: { ...report, durationSec: 36 } }); break;
      case "unsupported completion": await change({ connected: { ...report, completionRate: 0.91 } }); break;
      case "promoted": await change({ promotedAt: SUNDAY - HOUR }); break;
      case "counterexample": await add(3, { connected: { ...report, retentionAt3s: 0.91 } }); break;
      case "unverified": await patch({ ownership: "unverified" }); break;
      case "disconnecting": await t.run(ctx => ctx.db.patch(connection, { zernioCleanupPending: true })); break;
      case "removed": await t.run(ctx => ctx.db.patch(connection,
        { zernioRemovedPosts: [{ postId: "740000000000000001", at: SUNDAY - HOUR }] })); break;
      case "new post only": await change({ createTime: SUNDAY - 47 * HOUR }); break;
      case "photo": await change({ contentType: "photo" }); break;
      case "synthetic single": await t.run(ctx => ctx.db.delete(second)); break;
    }
    expect(await run()).toMatchObject({ sent: false });
    expect(await reviews()).toEqual([]);
    expect(provider).not.toHaveBeenCalled();
  });
});


describe("attempts, retries and changes of mind", () => {
  it.each([
    ["refused", { ok: true, content: '{"ok":false}', usage }],
    ["rewrite", { ok: true, content: '{"ok":true,"message":"publish now"}', usage }],
    ["format error", { ok: true, content: "yes", usage }],
    ["timeout", { ok: false, reason: "offline failure", usage }],
  ] as [string, OpenRouterResult][])("never turns a %s into a second call, a text or an experiment", async (_, result) => {
    const { t, creatorId, project, run, reviews } = await setup();
    await project();
    provider.mockResolvedValue(result);
    expect(await run()).toMatchObject({ sent: false });
    vi.setSystemTime(SUNDAY + 2 * HOUR);
    expect(await run()).toMatchObject({ sent: false });
    expect(provider).toHaveBeenCalledOnce();
    const [c, costs, budget] = await t.run(ctx => Promise.all([
      ctx.db.get(creatorId), ctx.db.query("costEvents").collect(), ctx.db.query("budgets").first(),
    ]));
    expect(costs).toHaveLength(1);
    expect(costs[0]).toMatchObject({ creatorId, succeeded: result.ok, costUsd: usage.costUsd });
    expect(budget?.messages).toBe(0);
    expect(c?.attentionStarts).toBeUndefined();
    expect(c?.experiments).toEqual([]);
    expect(await reviews()).toHaveLength(0);
  });

  it("two overlapping jobs have one screen, one budget reservation and one queued delivery", async () => {
    const { t, creatorId, project, run, reviews } = await setup();
    await project();
    expect((await Promise.all([run(), run()])).filter(r => r.sent)).toHaveLength(1);
    expect(provider).toHaveBeenCalledOnce();
    expect(await reviews()).toHaveLength(1);
    expect((await t.run(ctx => ctx.db.get(creatorId)))?.attentionStarts).toHaveLength(1);
    expect(await t.run(ctx => ctx.db.query("jobs").collect())).toHaveLength(1);
  });

  it("ignores a delayed approval after a correction and rejects another creator's token", async () => {
    const { t, creatorId, project, rule, reviews } = await setup();
    await project();
    const other = await t.run(ctx => seedCreator(ctx, "outsider"));
    const claim = await t.mutation(internal.review.weekly.claimPilot, { creatorId });
    if (!("attempt" in claim)) throw Error("expected one candidate");
    const admit = (owner: Id<"creators">) => t.mutation(internal.review.weekly.admitPilot, { creatorId: owner, attempt: claim.attempt });
    expect(await admit(other)).toMatchObject({ sent: false });
    await rule("No more editing tips, please.");
    expect(await admit(creatorId)).toEqual({ sent: false, reason: "weekly evidence changed" });
    vi.setSystemTime(SUNDAY + 61_000);
    expect(await admit(creatorId)).toEqual({ sent: false, reason: "review attempt expired" });
    expect(await reviews()).toHaveLength(0);
  });

  it("will not spend a slot or leave a plan after another discretionary start wins the race", async () => {
    const { t, creatorId, project, reviews } = await setup();
    await project();
    const claim = await t.mutation(internal.review.weekly.claimPilot, { creatorId });
    if (!("attempt" in claim)) throw Error("expected one candidate");
    const first = await t.mutation(internal.core.messages.send, {
      creatorId, dedupeKey: "test:post", kind: "post_read", proactive: true, surface: "imessage", body: "A recent read",
    });
    expect(first.sent).toBe(true);
    expect(await t.mutation(internal.review.weekly.admitPilot, { creatorId, attempt: claim.attempt })).toMatchObject({ sent: false });
    expect(await reviews()).toHaveLength(0);
    expect((await t.run(ctx => ctx.db.get(creatorId)))?.attentionStarts).toHaveLength(1);
  });

  it("does not reuse a cached approval after a new grant or a quiet change of mind", async () => {
    const { t, connection, creatorId, run, reviews, check, patch, first } = await audience();
    expect(await run()).toEqual({ sent: true });
    const [m] = await reviews();
    expect(await check(m)).toBeNull();
    expect(await check({ ...m, body: "Please post right now." })).not.toBeNull();
    expect(await check({ ...m, links: ["https://example.invalid"] })).not.toBeNull();
    await t.run(ctx => ctx.db.patch(connection, { status: "disconnected" }));
    expect(await check(m)).not.toBeNull();
    await t.run(ctx => ctx.db.patch(connection, { status: "connected", zernioGeneration: 3 }));
    expect(await check(m)).not.toBeNull();
    await t.run(ctx => ctx.db.patch(connection, { zernioGeneration: 2 }));
    await patch({ attentionPace: "asked" });
    expect(await check(m)).not.toBeNull();
    await patch({ attentionPace: "daily" });
    expect(await check(m)).toBeNull();
    await t.run(ctx => ctx.db.patch(first, { promotedAt: SUNDAY }));
    expect(await check(m)).not.toBeNull();
    expect(await run()).toMatchObject({ sent: false });
    expect((await t.run(ctx => ctx.db.get(creatorId)))?.experiments).toEqual([]);
    expect(provider).toHaveBeenCalledOnce();
  });

  it("a different week's new evidence does not repeat the same advice", async () => {
    const { t, first, second, report, run, reviews, inbound } = await audience();
    expect(await run()).toEqual({ sent: true });
    vi.setSystemTime(SUNDAY + 7 * DAY);
    await inbound("I tried another draft");
    for (const [n, id] of [first, second].entries()) {
      await t.run(ctx => ctx.db.patch(id, { postId: "74000000000000001" + n,
        url: "https://www.tiktok.com/@tt_editor/video/74000000000000001" + n,
        connected: { ...report, asOf: Date.now() - HOUR }, createTime: Date.now() - (n + 3) * DAY }));
    }
    expect(await run()).toMatchObject({ sent: false });
    expect(provider).toHaveBeenCalledOnce();
    for (const id of [first, second]) {
      await t.run(ctx => ctx.db.patch(id, { connected: { ...report, asOf: Date.now() - HOUR, retentionAt3s: 0.82 } }));
    }
    expect(await run()).toEqual({ sent: true });
    const all = await reviews();
    expect(all).toHaveLength(2);
    expect(all[0].body).not.toEqual(all[1].body);
    expect(provider).toHaveBeenCalledTimes(2);
  });

  it("the real delivery rail withdraws a pending review on STOP, with no replacement", async () => {
    const { t, patch, project, run, reviews } = await setup();
    await project();
    expect(await run()).toEqual({ sent: true });
    await patch({ messagingPausedAt: SUNDAY });
    const [m] = await reviews();
    const hold = await t.mutation(internal.core.messages.beforePart, { messageId: m._id, phone: PHONE, partial: false });
    expect(hold).toBeTruthy();
    expect((await reviews())[0].withdrawnAt).toBe(SUNDAY);
    expect(await run()).toMatchObject({ sent: false });
    expect(provider).toHaveBeenCalledOnce();
  });
});


describe("real queue revalidation", () => {
  it.each(["revoke", "boost", "account change", "new directive", "budget", "pace", "outreach off"] as const)(
    "withdraws on %s before any text goes to the transport", async cause => {
      const { t, creatorId, first, connection, patch, run, reviews, rule } = await audience();
      expect(await run()).toEqual({ sent: true });
      const [m] = await reviews();
      const before = () => t.mutation(internal.core.messages.beforePart, { messageId: m._id, phone: PHONE, partial: false });
      expect(await before()).toBeNull();
      switch (cause) {
        case "revoke": await t.run(ctx => ctx.db.patch(connection, { status: "disconnected" })); break;
        case "boost": await t.run(ctx => ctx.db.patch(first, { promotedAt: Date.now() })); break;
        case "account change": await t.run(ctx => ctx.db.patch(connection, { zernioGeneration: 3 })); break;
        case "new directive": await rule("No weekly reviews please."); break;
        case "budget": await t.mutation(internal.core.budgets.bump, { creatorId, kind: "credits", usd: 1 }); break;
        case "pace": await patch({ attentionPace: "asked" }); break;
        case "outreach off": await t.mutation(internal.core.attention.setPilotOutreach, { enabled: false }); break;
      }
      const hold = await before();
      expect(hold).toBeTruthy();
      expect((await reviews())[0]).toMatchObject({ withdrawnAt: SUNDAY, heldReason: hold });
      expect(await before()).toEqual("already handled");
      expect((await t.query(internal.core.messages.startHeld, { creatorId, kind: "review", now: SUNDAY })) ?? "").not.toContain("unanswered");
      expect(await run()).toMatchObject({ sent: false });
      expect(provider).toHaveBeenCalledOnce();
    },
  );

  it("withdraws if the creator fixes the problem before delivery", async () => {
    const { t, project, run, reviews } = await setup();
    const idea = await project();
    expect(await run()).toEqual({ sent: true });
    const [m] = await reviews();
    await t.run(ctx => ctx.db.patch(idea, {
      project: { stage: "editing", startedAt: JOINED, filmedAt: SUNDAY - 5 * DAY, changedAt: SUNDAY },
    }));
    expect(await t.mutation(internal.core.messages.beforePart, {
      messageId: m._id, phone: PHONE, partial: false,
    })).toEqual("weekly evidence changed");
    expect((await reviews())[0].withdrawnAt).toBe(SUNDAY);
  });
});


describe("reopening a review from Today", () => {
  it("only reconstructs a delivered note while the source remains current", async () => {
    const { t, creatorId, patch, run, reviews, connection, first } = await audience();
    const results = () => t.withIdentity({ subject: "u_editor" }).query(api.ui.results, {});
    const stranger = await t.run(ctx => seedCreator(ctx, "stranger"));
    expect(stranger).not.toEqual(creatorId);
    await patch({ experiments: [{ id: "legacy", text: PRIVATE, proposedAt: JOINED }] });
    await t.run(ctx => ctx.db.insert("ownPostReads", { creatorId, ownPostId: first, createdAt: SUNDAY,
      produced: { skillVersion: "test", model: "test", thresholdsVersion: "test" }, depth: "read", card: {},
      modelOverride: { rung: "L1", why: PRIVATE } }));
    expect(await run()).toEqual({ sent: true });
    const [m] = await reviews();
    expect((await results())?.lastReview).toBeNull();
    await t.run(ctx => ctx.db.patch(m._id, { deliveredAt: SUNDAY }));
    vi.setSystemTime(SUNDAY + DAY);
    const shown = await results();
    expect(shown?.lastReview).toEqual({ ts: SUNDAY, body: m.body, links: [] });
    expect(shown?.week).toHaveLength(2);
    expect(JSON.stringify(shown)).not.toContain(PRIVATE);
    expect((await t.withIdentity({ subject: "u_stranger" }).query(api.ui.results, {}))?.lastReview).toBeNull();
    await t.run(ctx => ctx.db.patch(m._id, { body: PRIVATE }));
    expect((await results())?.lastReview).toBeNull();
    await t.run(ctx => ctx.db.patch(m._id, { body: m.body, failedReceiptAt: Date.now() }));
    expect((await results())?.lastReview).toBeNull();
    await t.run(ctx => ctx.db.patch(m._id, { failedReceiptAt: undefined }));
    await t.run(ctx => ctx.db.patch(connection, { status: "disconnected" }));
    const revoked = await results();
    expect(revoked?.lastReview).toBeNull();
    expect(revoked?.week).toEqual([]);
    expect(revoked?.rung.posted).toEqual(0);
    expect(provider).toHaveBeenCalledOnce();
  });

  it("does not age a six-hour measurement into a settled result, expose a boost or keep a switched profile", async () => {
    const { t, first, second, report, creatorId, patch } = await audience();
    await t.run(async ctx => {
      const asOf = SUNDAY - 3 * DAY + 6 * HOUR;
      await ctx.db.patch(first, { metricsAsOf: asOf, connected: { ...report, asOf } });
      await ctx.db.patch(second, { promotedAt: SUNDAY - HOUR });
      await ctx.db.insert("predictions", {
        creatorId, createdAt: JOINED, subject: { ownPostId: first }, confidence: "strong", expectedMultiple: 3,
        outcomeMultiple: 4, opinion: {}, produced: { skillVersion: "test", model: "test", thresholdsVersion: "test" },
      });
    });
    const results = () => t.withIdentity({ subject: "u_editor" }).query(api.ui.results, {});
    const view = await results();
    expect(view?.week).toMatchObject([{ id: first, multiple: null, sampled: false }]);
    expect(view?.trackRecord).toEqual([]);
    expect(view?.rung.medianMultiple).toBeNull();
    await patch({ handles: { tiktok: "new_account" } });
    expect((await results())?.week).toEqual([]);
    expect(provider).not.toHaveBeenCalled();
  });
});


it("reviews 50 synthetic seats on their own clocks twice with one budget and eligibility decision per seat", async () => {
  const t = convexTest(schema, modules);
  const profiles = await t.run(async ctx => {
    const seats = [];
    for (let i = 0; i < 50; i++) {
      const group = i % 10;
      const clock = ["America/New_York", "America/Chicago", "America/Denver", "UTC", "Europe/London"][Math.floor(i / 10)];
      const creatorId = await seedCreator(ctx, "pilot" + i, {
        createdAt: JOINED, beta: { slot: i + 1, adultConfirmedAt: JOINED, joinedAt: JOINED },
        timezone: group === 9 ? "Asia/Tokyo" : clock,
        channel: { kind: "imessage", paired: true, pairedAt: JOINED },
        phone: "+120255501" + String(i).padStart(2, "0"), phoneVerifiedAt: JOINED,
        messageConsentAt: group === 2 ? undefined : JOINED, plan: { status: "comped", founding: true },
        attentionPace: group === 0 ? "asked" : undefined,
        creativePrefs: { camera: group === 7 ? "voice" : "hands", minutes: 10, updatedAt: JOINED },
      });
      const stage = group === 3 ? "ready" : group === 8 ? "planned" : "editing";
      const blocker = group === 3 ? "caption" : group === 6 ? "clips" : group === 8 ? "camera" :
        group === 5 ? undefined : "opening";
      await ctx.db.insert("ideas", {
        creatorId, status: "hearted", fit: "yes", fitWhy: PRIVATE, evidenceLinks: [],
        version: { hook: PRIVATE }, messageText: PRIVATE, createdAt: JOINED, effort: { camera: "hands", minutes: 10 },
        produced: { skillVersion: "test", thresholdsVersion: "test", model: "test" },
        project: { stage, startedAt: JOINED, filmedAt: stage === "planned" ? undefined : SUNDAY - 5 * DAY,
          readyAt: stage === "ready" ? SUNDAY - 3 * DAY : undefined, changedAt: SUNDAY - 2 * DAY, blocker },
      });
      if (group !== 4) await ctx.db.insert("messages", {
        creatorId, direction: "in", surface: "imessage", ts: SUNDAY - DAY, body: PRIVATE + i, kind: "inbound",
      });
      seats.push({ creatorId, due: group !== 9, eligible: [1, 3, 6, 8].includes(group) });
    }
    return seats;
  });
  const due = await t.query(internal.review.weekly.dueForReview, { now: SUNDAY });
  expect(new Set(due)).toEqual(new Set(profiles.filter(p => p.due).map(p => p.creatorId)));
  for (let pass = 0; pass < 2; pass++) {
    for (const seat of profiles) {
      const result = await t.action(internal.review.weekly.run, { creatorId: seat.creatorId });
      expect(result.sent).toBe(!pass && seat.eligible);
    }
  }
  const [messages, jobs, costs] = await t.run(async ctx => Promise.all([
    ctx.db.query("messages").collect(), ctx.db.query("jobs").collect(), ctx.db.query("costEvents").collect(),
  ]));
  const sent = messages.filter(m => m.direction === "out");
  const expected = new Set(profiles.filter(p => p.eligible).map(p => p.creatorId));
  expect(sent).toHaveLength(20);
  expect(new Set(sent.map(m => m.creatorId))).toEqual(expected);
  expect(new Set(costs.map(m => m.creatorId))).toEqual(expected);
  expect(jobs).toHaveLength(20);
  expect(provider).toHaveBeenCalledTimes(20);
  expect(JSON.stringify(provider.mock.calls)).not.toContain(PRIVATE);
  expect(new Set(sent.map(m => m.body)).size).toBe(4);
  expect(Math.max(...sent.map(m => m.body.length))).toBeLessThanOrEqual(160);
  expect(sent.every(m => m.kind === "review" && splitParts(m.body).length === 1 && !m.body.includes("?"))).toBe(true);
}, 20_000);


describe("the creator's choices outrank the performance ledger", () => {
  it("a mixed legacy failure is not a creator dislike", async () => {
    const { t, creatorId, patch, project, run } = await setup();
    const ideaId = await project();
    await patch({ affinities: [{ key: "format:routine", score: -1.5, kind: "format", n: 1, updatedAt: SUNDAY }] });
    await t.run(ctx => ctx.db.insert("tasteEvents", {
      creatorId, ideaId, kind: "outcome_flop", at: SUNDAY - 2 * DAY, weight: -1.5, features: ["format:routine"],
    }));
    expect(await run()).toEqual({ sent: true });
  });

  it("a sourced boundary suppresses a tempting comparison, even after the original text scrolls out of view", async () => {
    const { t, creatorId, run } = await audience();
    await t.run(async ctx => {
      const id = await ctx.db.insert("messages", { creatorId, direction: "in", kind: "inbound", body: "No more metrics",
        surface: "imessage", ts: SUNDAY - 10 * DAY });
      await ctx.db.insert("personalRecords", {
        creatorId, key: "test", kind: "boundary", at: SUNDAY - 10 * DAY, active: true, text: "No more metrics",
        sourceMessageIds: [id], sourceNoteIds: [], sourcePostIds: [],
      });
    });
    expect(await run()).toMatchObject({ sent: false });
    expect(provider).not.toHaveBeenCalled();
  });

  it("does not send after the screen spent the remainder of today's budget", async () => {
    const { t, creatorId, project, run, reviews } = await setup();
    await project();
    provider.mockResolvedValue({ ok: true, content: '{"ok":true}', usage: { ...usage, costUsd: 1 } });
    expect(await run()).toMatchObject({ sent: false });
    expect(await reviews()).toEqual([]);
    expect((await t.run(ctx => ctx.db.get(creatorId)))?.attentionStarts).toBeUndefined();
    expect(provider).toHaveBeenCalledOnce();
  });
});
