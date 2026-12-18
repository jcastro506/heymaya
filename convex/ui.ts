import { betaPermission } from "./core/aiConsent";
/**
 * The thin UI's reads and its two write paths (plan §7 S4). Every tab is a reactive
 * query over the rows Maya writes; the web writes only settings and directives, and
 * every control here has a chat equivalent (§1). Clerk identity scopes everything.
 */

import { revokeMemoryRule } from "./agent/personalHistory";
import { refreshMemory } from "./agent/refreshMemory";
import { experiment } from "./core/learning";
import { v } from "convex/values";
import { attentionPace, canReopen } from "./lib/contact";
import { choosePace, paceOf, validHours } from "./core/attention";
import { pausedByThem } from "./core/paused";
import { setupAdvice } from "./account/setup";
import { type ProjectResult, changeProject, ideaInventory, projectArgs, projectResult, projectView } from "./core/projects";
import { applyIdeaAct } from "./core/ideaActs";
import { isUnseen } from "./core/unseen";
import { TIERS, entitlementsFor, offeredTiers, price, tierCopy } from "./billing/tiers";
import { enabledPlatforms } from "./config/platforms";
import { partnershipsOpen } from "./partnerships/store";
import { pilotDeals } from "./partnerships/opportunityState";
import { publicView, readKitV2, verifiedKitAccount } from "./partnerships/kitData";
import { kitIsLive, kitUrl } from "./partnerships/kitPage";
import { brandsPaying } from "./partnerships/signals";
import { markApplied as markAppliedFor } from "./partnerships/delivery";
import { connectionFor, granted, postForGrant, postsForGrant } from "./connections/access";
import { connectedFrom, DIAGNOSIS_WORDS, freshConnected, numbersFor } from "./connections/numbers";
import { appCards } from "./connections/audience";
import { avatarKey, coverForUrl, coverKey, mediaUrl } from "./media";
import { recordAction } from "./core/act";
import { internalQuery, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { mutation } from "./lib/functions";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { summarize, type Affinity } from "./taste/affinities";
import { recentOrganic, visiblePost } from "./taste/evidence";
import { pilotWeeklyReceipt } from "./review/weekly";
import { computeRung, engagement } from "./review/rung";
import { laneBenchmarkFor } from "./scout/benchmarks";
import { clip } from "./lib/clip";
import { liveBlocks } from "./calendar/liveness";
import { saveTrendIdea, trendsFor } from "./scout/trends";

async function me(ctx: QueryCtx | MutationCtx): Promise<Doc<"creators"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  return (await ctx.db.query("creators").withIndex("by_clerkUserId", (q) => q.eq("clerkUserId", identity.subject)).first()) as Doc<"creators"> | null;
}

/** Today: is she working, what did she send, what's next. */
export const today = query({
  args: {},
  handler: async (ctx) => {
    const c = await me(ctx);
    if (!c) return null;
    const now = Date.now();
    const dayAgo = now - 24 * 3600 * 1000;
    // iPhone Today needs the current project. Never send a transcript to a
    // pilot workspace or subscribe it to job and watchlist churn.
    const messages = c.beta ? [] : (await ctx.db.query("messages").withIndex("by_creator_and_ts", (q) => q.eq("creatorId", c._id)).order("desc").take(30)) as Doc<"messages">[];
    const sentToday = messages.filter((m) => m.direction === "out" && !m.withdrawnAt && m.ts >= dayAgo).map((m) => ({ id: m._id, kind: m.kind ?? "reply", body: m.body, links: m.links ?? [], ts: m.ts, delivered: Boolean(m.deliveredAt), error: m.deliveryError ?? null }));
    const jobs = c.beta ? [] : (await ctx.db.query("jobs").withIndex("by_creator", (q) => q.eq("creatorId", c._id)).collect()) as Doc<"jobs">[];
    const running = jobs.filter((j) => j.status === "running" || j.status === "queued").map((j) => j.kind);
    const tracked = c.beta ? [] : (await ctx.db.query("trackedAccounts").withIndex("by_creator", (q) => q.eq("creatorId", c._id)).collect()) as Doc<"trackedAccounts">[];
    const active = tracked.filter((t) => t.status === "active");
    const lastSample = active.reduce((m, t) => Math.max(m, t.lastSampledAt ?? 0), 0);
    const rows = await ctx.db.query("ownPosts").withIndex("by_creator", q =>
      q.eq("creatorId", c._id).lte("createTime", now)).order("desc").take(c.beta ? 28 : 7);
    const visible = c.beta && rows.length ? await visiblePost(ctx, c) : null;
    const posts = visible ? rows.map(visible).filter((p): p is Doc<"ownPosts"> =>
      !!p && p.metricsAsOf >= p.createTime && p.metricsAsOf <= now).slice(0, 7) : rows;
    const blocks = await liveBlocks(ctx, c._id, (await ctx.db.query("calendarBlocks").withIndex("by_creator", (q) => q.eq("creatorId", c._id).gte("start", now)).take(10)) as Doc<"calendarBlocks">[]);
    const block = blocks.find((b) => b.status === "confirmed" || b.status === "moved") ?? blocks.find((b) => b.status === "proposed") ?? null;
    const statusLine = !c.channel.paired
      ? "Not connected to Messages yet. Tap Text Maya in setup to finish."
      : c.beta ? ""
      : !posts.length
        ? "You can start a video before you have any posts."
      : !c.dossier
        ? running.some(j => j === "ingest_catalogue" || j === "first_read") ? "Going through your posts." : "Choose one video to work on today."
        : `Watching ${active.length} account${active.length === 1 ? "" : "s"}.${lastSample ? ` Last look ${Math.round((now - lastSample) / 3_600_000)}h ago.` : ""}${running.length ? ` Working on ${running.length} thing${running.length === 1 ? "" : "s"}.` : ""}`;
    return {
      statusLine,
      starter: Boolean(c.starterIdea),
      linked: Boolean(c.handles.tiktok),
      paired: c.channel.paired,
      canText: canReopen(c),
      dossier: Boolean(c.dossier),
      sentToday,
      nextBlock: block ? { kind: block.kind, start: block.start, end: block.end, title: block.title, status: block.status } : null,
      week: await Promise.all(posts.map(async (p) => ({ id: p._id, url: p.url, platform: p.platform, createTime: p.createTime, views: p.metrics.views, multiple: p.multiple ?? null, metricsAsOf: p.metricsAsOf, cover: await mediaUrl(ctx, p.platform, "cover", coverKey(p.platform, p.url, p.postId)) }))),
    };
  },
});

export const project = mutation({
  args: projectArgs,
  returns: projectResult,
  handler: async (ctx, a): Promise<ProjectResult> => {
    const c = await me(ctx);
    return c ? changeProject(ctx, c, a, "app") : { ok: false, body: "Sign in again to continue." };
  },
});

/** Ideas: the inventory and the scoreboard. */
export const ideas = query({
  args: { unpostedOnly: v.optional(v.boolean()), savedOnly: v.optional(v.boolean()) },
  handler: async (ctx, a) => {
    const c = await me(ctx);
    if (!c) return null;
    const rows = await ideaInventory(ctx, c._id, 100);
    const mapped = rows
      .filter((i) => !a.unpostedOnly || i.status !== "posted")
      .filter((i) => !a.savedOnly || i.savedAt)
      .map((i) => ({ ...projectView(i), id: i._id, status: i.status, saved: Boolean(i.savedAt), unseen: isUnseen(i, Date.now()), reaction: i.reaction ?? null, newForYou: Boolean(i.newForYou), features: i.features ?? null, fitWhy: i.fitWhy, evidenceLinks: i.evidenceLinks, version: i.version as { hook?: string; onScreenText?: string; lengthSec?: number; sound?: string } | null, messageText: i.messageText, sentAt: i.sentAt ?? null, postedAt: i.postedAt ?? null, matchedPostId: i.matchedPostId ?? null }));
    return await Promise.all(mapped.map(async (m) => ({ ...m, evidenceCovers: await Promise.all(m.evidenceLinks.map((l) => coverForUrl(ctx, l))) })));
  },
});

/** Trending (scout/trends): the live trends she thinks fit them, with what each is and their version. */
export const trends = query({
  args: {},
  handler: async (ctx) => {
    const c = await me(ctx);
    if (!c) return null;
    const rows = await trendsFor(ctx, c, Date.now());
    return await Promise.all(rows.map(async (r) => ({
      id: r.trendId, verdict: r.verdict, why: r.why, hook: r.hook, onScreenText: r.onScreenText, lengthSec: r.lengthSec, ideaId: r.ideaId,
      sound: r.title, kind: r.kind, what: r.what, beats: r.beats, trendText: r.trendText || null, difficulty: r.difficulty, solo: r.solo, momentum: r.momentum, inYourLane: r.niche,
      examples: await Promise.all(r.examples.map(async (e) => ({ url: e.url, handle: e.handle, cover: await coverForUrl(ctx, e.url) }))),
    })));
  },
});

/** "Save it" on a trend: it becomes one of their ideas, like saving in chat. */
export const saveTrend = mutation({
  args: { id: v.id("trends") },
  handler: async (ctx, a): Promise<{ ok: boolean; ideaId?: string }> => {
    const c = await me(ctx);
    if (!c) return { ok: false };
    const r = await saveTrendIdea(ctx, { creatorId: c._id, trendId: a.id, now: Date.now() });
    return { ok: r.ok, ...(r.ideaId ? { ideaId: String(r.ideaId) } : {}) };
  },
});

/** Lane: who she watches and what moved. */
export const lane = query({
  args: {},
  handler: async (ctx) => {
    const c = await me(ctx);
    if (!c) return null;
    const tracked = (await ctx.db.query("trackedAccounts").withIndex("by_creator", (q) => q.eq("creatorId", c._id)).collect()) as Doc<"trackedAccounts">[];
    const signals = (await ctx.db.query("signals").withIndex("by_creator", (q) => q.eq("creatorId", c._id)).order("desc").take(30)) as Doc<"signals">[];
    const lastByAccount = new Map<Id<"trackedAccounts">, Doc<"signals">>();
    for (const s of signals) if (s.trackedAccountId && !lastByAccount.has(s.trackedAccountId)) lastByAccount.set(s.trackedAccountId, s);
    return {
      accounts: await Promise.all(tracked.filter((t) => t.status !== "removed").map(async (t) => ({
        id: t._id,
        platform: t.platform,
        handle: t.handle,
        status: t.status,
        baseline: t.medianPace24h ?? null,
        baselineN: t.baselineN,
        lastSampledAt: t.lastSampledAt ?? null,
        avatar: await mediaUrl(ctx, t.platform, "avatar", avatarKey(t.handle)),
        lastBreakout: lastByAccount.get(t._id) ? { score: lastByAccount.get(t._id)!.score, verdict: lastByAccount.get(t._id)!.verdict, why: lastByAccount.get(t._id)!.why, at: lastByAccount.get(t._id)!.createdAt } : null,
      }))),
      rising: signals.filter((s) => s.kind === "shape").slice(0, 10).map((s) => ({ id: s._id, why: s.why, verdict: s.verdict, at: s.createdAt })),
      keywords: ((c.dossier as { keywords?: string[] } | undefined)?.keywords ?? []),
    };
  },
});

/** Settings: what she knows and what they told her. */
export const settings = query({
  args: {},
  handler: async (ctx) => {
    const c = await me(ctx);
    if (!c) return null;
    const directives = (await ctx.db.query("directives").withIndex("by_creator_and_active", (q) => q.eq("creatorId", c._id).eq("active", true)).collect()) as Doc<"directives">[];
    const d = c.dossier as { persona?: { summary?: string; register?: string }; works?: Array<{ claim: string }>; doesNot?: Array<{ claim: string }>; keywords?: string[]; mode?: string } | undefined;
    return {
      handles: c.handles,
      avatars: { tiktok: c.handles.tiktok ? await mediaUrl(ctx, "tiktok", "avatar", avatarKey(c.handles.tiktok)) : null, instagram: c.handles.instagram ? await mediaUrl(ctx, "instagram", "avatar", avatarKey(c.handles.instagram)) : null },
      niche: c.niche,
      timezone: c.timezone,
      quietHours: c.quietHours,
      beta: Boolean(c.beta),
      ...(c.beta ? { aiSharing:{owner:c._id,enabled:betaPermission(c),revision:c.aiSharing?.revision??0} } : {}),
      attentionPace: paceOf(c),
      // The You tab can show explicit choices without loading the memory editor.
      filming: c.creativePrefs?.camera || c.creativePrefs?.minutes
        ? { camera: c.creativePrefs.camera, minutes: c.creativePrefs.minutes }
        : null,
      paused: pausedByThem(c),
      optedOut: c.channel.optedOutAt !== undefined,
      tone: c.tone,
      paired: c.channel.paired,
      plan: c.plan.status,
      founding: c.plan.founding,
      tier: entitlementsFor(c.plan).tier,
      /** What to call their plan (the tier id is internal). */
      tierLabel: c.beta ? "Maya" : tierCopy(entitlementsFor(c.plan).tier).label,
      accountCap: entitlementsFor(c.plan).accounts,
      /** Always false (TikTok only). Kept: app builds before 2026-11-13 show Instagram when the key is missing. */
      instagramEnabled: false,
      platforms: enabledPlatforms(),
      trialEndsAt: c.plan.trialEndsAt ?? null,
      currentPeriodEnd: c.plan.currentPeriodEnd ?? null,
      knows: d && (d.persona || d.works || d.doesNot || d.keywords) ? { summary: d.persona?.summary ?? null, register: d.persona?.register ?? null, works: (d.works ?? []).map((w) => w.claim), doesNot: (d.doesNot ?? []).map((w) => w.claim), keywords: d.keywords ?? [], mode: d.mode ?? c.mode } : null,
      notes: (c.notes ?? []).filter((n) => !n.tombstonedAt && (!n.expiresHint || n.expiresHint>Date.now())).map((n) => ({ id: n.id, text: n.text, kind: n.kind, at: n.at })),
      rules: directives.map((r) => ({ id: r._id, text: r.verbatim, at: r.createdAt })),
      taste: { note: c.taste?.text ?? null, updatedAt: c.taste?.updatedAt ?? null, ...summarize((c.affinities ?? []) as Affinity[], Date.now()), events: (await ctx.db.query("tasteEvents").withIndex("by_creator", (q) => q.eq("creatorId", c._id)).take(1)).length > 0 },
    };
  },
});

export const updateSettings = mutation({
  args: { pace: v.optional(attentionPace), paused: v.optional(v.boolean()), quietHours: v.optional(v.object({ start: v.string(), end: v.string() })), tone: v.optional(v.union(v.literal("coach"), v.literal("friend"), v.literal("blunt"))), timezone: v.optional(v.string()), niche: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ ok: boolean; error?: string }> => {
    const c = await me(ctx);
    if (!c || c.plan.status === "deleting") return { ok: false, error: "Sign in again to change settings." };
    if ((a.quietHours || a.timezone !== undefined) && !validHours(a.quietHours ?? c.quietHours, a.timezone ?? c.timezone))
      return { ok: false, error: "Choose a valid time zone and different start and end times." };
    if (a.paused !== undefined) {
      const pause = await ctx.runMutation(internal.core.routines.setPaused, { creatorId: c._id, paused: a.paused });
      if (!pause.ok) return { ok: false, error: pause.body };
    }
    if (a.pace) await choosePace(ctx, c, a.pace);
    const patch: Partial<Doc<"creators">> = { updatedAt: Date.now() };
    if (a.quietHours) patch.quietHours = a.quietHours;
    if (a.tone) patch.tone = a.tone;
    if (a.timezone) patch.timezone = a.timezone;
    if (a.niche !== undefined) patch.niche = a.niche.slice(0, 300);
    await ctx.db.patch(c._id, patch);
    const changed = [a.pace && "texting frequency", a.paused !== undefined && "texting pause", a.quietHours && `quiet hours ${a.quietHours.start}–${a.quietHours.end}`, a.tone && `tone ${a.tone}`, a.timezone && `time zone ${a.timezone}`, a.niche !== undefined && "what they make"].filter(Boolean).join(", ");
    if (changed) await recordAction(ctx, { creatorId: c._id, kind: "settings.update", summary: `changed ${changed}` });
    return { ok: true };
  },
});

/** A correction to what she knows becomes a directive, verbatim (§14.1 correct-me control). */
export const correct = mutation({
  args: { text: v.string() },
  handler: async (ctx, a): Promise<{ ok: boolean }> => {
    const c = await me(ctx);
    const text=a.text.trim();
    if (!c || c.plan.status==="deleting" || !text || text.length>500) return { ok: false };
    const rules=await ctx.db.query("directives").withIndex("by_creator_and_active",q=>q.eq("creatorId",c._id).eq("active",true)).collect();
    if (rules.some(r=>r.verbatim===text)) return {ok:true};
    if (rules.length>=75) return {ok:false};
    await ctx.db.insert("directives", { creatorId: c._id, kind: "correction", verbatim: text, active: true, source: "settings", createdAt: Date.now() });
    await recordAction(ctx, { creatorId: c._id, kind: "correction.add", summary: "added an instruction" });
    await refreshMemory(ctx,c,"personal",60_000);
    return { ok: true };
  },
});

export const revokeRule = mutation({
  args: { id: v.id("directives") },
  handler: async (ctx, a): Promise<{ ok: boolean }> => {
    const c = await me(ctx);
    const row = (await ctx.db.get(a.id)) as Doc<"directives"> | null;
    if (!c || !row || !await revokeMemoryRule(ctx,c,row)) return { ok: false };
    await recordAction(ctx, { creatorId: c._id, kind: "rule.revoke", objectId: a.id, summary: "removed an instruction" });
    return { ok: true };
  },
});

/**
 * "Not for me" from the app. Same effect as saying it in chat: the idea is passed AND her
 * taste learns from it (the old web path only flipped the status; audit gap 1).
 */
export const passIdea = mutation({
  args: { id: v.id("ideas") },
  handler: async (ctx, a): Promise<{ ok: boolean }> => {
    const c = await me(ctx);
    if (!c) return { ok: false };
    return { ok: (await applyIdeaAct(ctx, c._id, a.id, "pass", { origin: "app" })).ok };
  },
});

/**
 * N1: ideas that were on their screen. Batched and idempotent (the app sends ids as cards appear);
 * owner-checked; a seen idea is never offered in Messages as new.
 */
export const markIdeasSeen = mutation({
  args: { ids: v.array(v.id("ideas")) },
  handler: async (ctx, a): Promise<{ ok: boolean; marked: number }> => {
    const c = await me(ctx);
    if (!c) return { ok: false, marked: 0 };
    const now = Date.now();
    let marked = 0;
    for (const id of a.ids.slice(0, 50)) {
      const i = (await ctx.db.get(id)) as Doc<"ideas"> | null;
      if (!i || i.creatorId !== c._id || i.seenAt) continue;
      await ctx.db.patch(id, { seenAt: now });
      marked++;
    }
    return { ok: true, marked };
  },
});

/** Bring a passed idea back (I1; chat has the same act through `idea_status`). */
export const restoreIdea = mutation({
  args: { id: v.id("ideas") },
  handler: async (ctx, a): Promise<{ ok: boolean }> => {
    const c = await me(ctx);
    if (!c) return { ok: false };
    return { ok: (await applyIdeaAct(ctx, c._id, a.id, "restore", { origin: "app" })).ok };
  },
});

/** Save (or unsave) from the app: into the swipe file and her searchable memory, like "save" in chat. */
export const saveIdea = mutation({
  args: { id: v.id("ideas"), saved: v.boolean() },
  handler: async (ctx, a): Promise<{ ok: boolean }> => {
    const c = await me(ctx);
    if (!c) return { ok: false };
    return { ok: (await applyIdeaAct(ctx, c._id, a.id, a.saved ? "save" : "unsave", { origin: "app" })).ok };
  },
});

/** Results: last week as she saw it (§7 S4). The rung and its reasons, the posts, the track record, the experiments. */
export const results = query({
  args: {},
  handler: async (ctx) => {
    const c = await me(ctx);
    if (!c || c.plan.status === "deleting") return null;
    const now = Date.now();
    const since = now - 7 * 86_400_000;
    const handle = c.handles.tiktok?.trim().replace(/^@/, "").toLowerCase();
    const all = c.beta
      ? (await recentOrganic(ctx, c, 80, now)).flatMap(p => {
          const link = p.url.match(/^https:\/\/(?:www\.|m\.)?tiktok\.com\/@([\w.-]+)\/(video|photo)\/(\d+)\/?(?:[?#]|$)/i);
          if (!link || link[1].toLowerCase() !== handle || link[3] !== p.postId ||
              (p.source !== "scrape" && !(p.source === "zernio" && p.connected?.accountId)) ||
              !(p.metricsAsOf >= p.createTime && p.metricsAsOf <= now && p.metricsAsOf >= since)) return [];
          const metricsAsOf = p.source === "zernio" ? Math.min(p.metricsAsOf, p.connected?.asOf ?? 0) : p.metricsAsOf;
          return [{ ...p, metricsAsOf, url: p.url.split(/[?#]/)[0] }];
        })
      : await ctx.db.query("ownPosts").withIndex("by_creator", q => q.eq("creatorId", c._id)).order("desc").take(80);
    // Age since publication is not the age at which the counts were measured.
    const ageHours = (p: Doc<"ownPosts">) => ((c.beta ? p.metricsAsOf : now) - p.createTime) / 3_600_000;
    const multiple = (p: Doc<"ownPosts">) => c.beta && ageHours(p) < 48 ? null : p.multiple ?? null;
    const week = all.filter((p) => p.promotedAt===undefined && p.createTime >= since);
    const history = all.filter(p => p.promotedAt === undefined && p.createTime < since && (!c.beta || ageHours(p) >= 48)).slice(0, 40);
    const planned = c.beta ? null : (c.dossier as { cadence?: { postsPerWeek?: number } } | undefined)?.cadence?.postsPerWeek ?? null;
    const rung = computeRung({
      week: week.map(p => ({ views: p.metrics.views, multiple: multiple(p), likes: p.metrics.likes, comments: p.metrics.comments, shares: p.metrics.shares, saves: p.metrics.saves ?? 0, ageHours: ageHours(p) })),
      planned: planned && planned > 0 ? planned : null,
      history: history.map((p) => ({ views: p.metrics.views, comments: p.metrics.comments, shares: p.metrics.shares, saves: p.metrics.saves ?? 0 })),
    });
    const reads = c.beta ? [] : await ctx.db.query("ownPostReads").withIndex("by_creator", q => q.eq("creatorId", c._id)).order("desc").take(80);
    const override = reads.find((r) => r.modelOverride)?.modelOverride ?? null;
    const predictions = ctx.db.query("predictions").withIndex("by_creator", q => q.eq("creatorId", c._id));
    const visible = new Set(all.filter(p => ageHours(p) >= 48).map(p => p._id));
    const preds = c.beta
      ? (await predictions.order("desc").take(80)).filter(p => p.subject.ownPostId && visible.has(p.subject.ownPostId))
      : await predictions.collect();
    const by = new Map<string, { expected: number; actuals: number[] }>();
    for (const p of preds) {
      if (p.outcomeMultiple === undefined) continue;
      const cur = by.get(p.confidence) ?? { expected: p.expectedMultiple, actuals: [] };
      cur.actuals.push(p.outcomeMultiple);
      by.set(p.confidence, cur);
    }
    const lastReview = c.beta ? await pilotWeeklyReceipt(ctx, c, now) :
      (await ctx.db.query("messages").withIndex("by_creator_and_ts", q => q.eq("creatorId", c._id)).order("desc").take(60))
        .find(m => m.direction === "out" && m.kind === "review") ?? null;
    const lane = await laneBenchmarkFor(ctx, c._id, now);
    return {
      rung: c.beta && rung.rung === "L1" ? { ...rung, why: "The median view count is lower than usual." }
        : c.beta && rung.rung === "L2" ? { ...rung, why: "The combined rate of comments, shares and saves is lower than usual." } : rung,
      lane: { usable: lane.usable, medianViews: lane.medianViews, p75Views: lane.p75Views, why: lane.why, computedAt: lane.computedAt },
      override,
      week: week.map(p => ({ id: p._id, url: p.url, platform: p.platform, createTime: p.createTime, views: p.metrics.views, multiple: multiple(p), engagementPerView: engagement({ views: p.metrics.views, comments: p.metrics.comments, shares: p.metrics.shares, saves: p.metrics.saves ?? 0 }), source: p.source, metricsAsOf: p.metricsAsOf, sampled: ageHours(p) >= 48 })),
      trackRecord: Array.from(by.entries()).map(([confidence, x]) => { const s = [...x.actuals].sort((m, n) => m - n); return { confidence, expected: x.expected, medianActual: s[Math.floor(s.length / 2)], n: s.length }; }),
      openPredictions: preds.filter((p) => p.scoredAt === undefined).length,
      experiments: c.beta ? [] : [...(c.experiments ?? [])].sort((x, y) => y.proposedAt - x.proposedAt).slice(0, 6).map((e) => ({ id: e.id, text: e.text, proposedAt: e.proposedAt, result: e.result ?? null })),
      lastReview: lastReview ? { body: lastReview.body, ts: lastReview.ts, links: lastReview.links ?? [] } : null,
    };
  },
});

/** Plan: the calendar week (§7 S4). Blocks she proposed or they confirmed, and the events she intends to use. */
export const plan = query({
  args: {},
  handler: async (ctx) => {
    const c = await me(ctx);
    if (!c) return null;
    const now = Date.now();
    const horizon = now + 14 * 86_400_000;
    const blocks = await liveBlocks(ctx, c._id, (await ctx.db.query("calendarBlocks").withIndex("by_creator", (q) => q.eq("creatorId", c._id).gte("start", now - 86_400_000).lte("start", horizon)).collect()) as Doc<"calendarBlocks">[]);
    const events = (await ctx.db.query("calendarEvents").withIndex("by_creator_start", (q) => q.eq("creatorId", c._id).gte("start", now).lte("start", horizon)).collect()) as Doc<"calendarEvents">[];
    const conn = (await ctx.db.query("connections").withIndex("by_creator", (q) => q.eq("creatorId", c._id).eq("provider", "google_calendar")).first()) as Doc<"connections"> | null;
    const bestHours = (c.dossier as { cadence?: { bestHoursLocal?: number[] } } | undefined)?.cadence?.bestHoursLocal ?? [];
    return {
      connected: conn?.status === "connected" || c.deviceCalendar?.status === "granted",
      /** The iPhone calendar's answer: null until asked (calendar/device). */
      deviceCalendar: c.deviceCalendar?.status ?? null,
      timezone: c.timezone,
      blocks: blocks.filter((b) => b.status !== "deleted").map((b) => ({ id: b._id, rev: b.rev ?? 0, kind: b.kind, title: b.title, start: b.start, end: b.end, status: b.status, onCalendar: Boolean(b.externalEventId || b.deviceEventId), ideaId: b.ideaId ?? null })),
      events: events.filter((e) => e.status === "active" && e.class !== "private").map((e) => ({ id: e.externalId, title: e.title, start: e.start, end: e.end, allDay: e.allDay, class: e.class, link: e.htmlLink ?? null })),
      bestHours,
    };
  },
});

/**
 * P1: their plan and every plan, for the app. Prices and allowances come from billing/tiers.ts
 * only (the app has no price literals; a test checks). Doors read `entitlementsFor`, the same
 * function this reports from, so what the app shows is what the server enforces.
 */
export const plans = query({
  args: {},
  handler: async (ctx) => {
    const c = await me(ctx);
    if (!c) return null;
    const mine = entitlementsFor(c.plan);
    return {
      current: { beta: Boolean(c.beta), tier: mine.tier, status: c.plan.status, trialEndsAt: c.plan.trialEndsAt ?? null, renewsAt: c.plan.currentPeriodEnd ?? null, subscribed: Boolean(c.plan.stripeSubscriptionId), partnershipsOpen: partnershipsOpen(c) }, // the same door Deals and her tools read
      // Only the plans on offer now (TikTok only: Maya and Maya + Deals), in their current words.
      tiers: c.beta ? [] : offeredTiers().map((t) => ({ tier: t, label: tierCopy(t).label, blurb: tierCopy(t).blurb, monthly: price(TIERS[t].priceUsd), annual: price(TIERS[t].annualUsd), accounts: TIERS[t].accounts, partnerships: TIERS[t].partnerships.researchPerMonth > 0 })),
    };
  },
});

/** B6: one application, question by question, for the app's copy-each-answer screen. */
export const application = query({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    const c = await me(ctx);
    if (!c || c.beta) return null;
    const id = ctx.db.normalizeId("partnershipOpportunities", a.id);
    const row = id ? ((await ctx.db.get(id)) as Doc<"partnershipOpportunities"> | null) : null;
    if (!row || row.creatorId !== c._id) return null;
    const o = row.data as { brand?: string; route?: string; routeUrl?: string; officialApplicationUrl?: string; applicationFields?: Array<{ label: string; required: boolean; type: string }>; appliedAt?: number; status?: string };
    if (o.route !== "application") return null;
    const drafts = (await ctx.db.query("partnershipDrafts").withIndex("by_opportunity", (q) => q.eq("opportunityId", row._id)).collect()) as Doc<"partnershipDrafts">[];
    const latest = drafts.map((d) => d.data as { answers?: Array<{ label: string; answer: string }>; createdAt: number; status: string }).filter((d) => d.status !== "canceled").sort((x, y) => y.createdAt - x.createdAt)[0];
    const answers = new Map((latest?.answers ?? []).map((x) => [x.label, x.answer]));
    return {
      id: row._id,
      brand: o.brand ?? row.brandDomain,
      formUrl: o.officialApplicationUrl ?? o.routeUrl ?? null,
      applied: Boolean(o.appliedAt),
      status: o.status ?? "discovered",
      questions: (o.applicationFields ?? []).map((f) => ({ label: f.label, required: f.required, type: f.type, answer: answers.get(f.label) ?? null })),
    };
  },
});

/** "I submitted it" from the app; the same record she writes when they tell her in Messages. */
export const markApplied = mutation({
  args: { id: v.id("partnershipOpportunities") },
  handler: async (ctx, a): Promise<{ ok: boolean }> => {
    const c = await me(ctx);
    const row = (await ctx.db.get(a.id)) as Doc<"partnershipOpportunities"> | null;
    if (!c || c.beta || !row || row.creatorId !== c._id) return { ok: false };
    await markAppliedFor(ctx, c._id, a.id);
    await recordAction(ctx, { creatorId: c._id, kind: "application.submitted", objectId: a.id, summary: `submitted their application to ${(row.data as { brand?: string }).brand ?? row.brandDomain}` });
    return { ok: true };
  },
});

/** A block control from the web has the same effect as the words in chat (§1). Writes go through the same actions. */
export const blockControl = mutation({
  args: { expectedRev: v.optional(v.number()), id: v.id("calendarBlocks"), op: v.union(v.literal("confirm"), v.literal("delete"), v.literal("move")), start: v.optional(v.number()), end: v.optional(v.number()) },
  handler: async (ctx, a): Promise<{ ok: boolean; changed?: boolean }> => {
    const c = await me(ctx);
    const b = (await ctx.db.get(a.id)) as Doc<"calendarBlocks"> | null;
    if (!c || !b || b.creatorId !== c._id) return { ok: false };
    // The app shows a block at a revision; if Maya (or another device) changed it since, say so instead of clobbering.
    if (a.expectedRev !== undefined && (b.rev ?? 0) !== a.expectedRev) return { ok: false, changed: true };
    const when = a.start ? new Date(a.start).toISOString().slice(0, 16).replace("T", " ") : "";
    await recordAction(ctx, { creatorId: c._id, kind: `block.${a.op === "delete" ? "drop" : a.op}`, objectId: a.id, summary: a.op === "confirm" ? `booked the "${b.title}" block` : a.op === "delete" ? `dropped the "${b.title}" block` : `moved the "${b.title}" block to ${when} UTC` });
    if (a.op === "confirm") await ctx.scheduler.runAfter(0, internal.calendar.blocks.confirm, { blockId: a.id });
    else if (a.op === "delete") await ctx.scheduler.runAfter(0, internal.calendar.blocks.remove, { blockId: a.id, expectedRev: a.expectedRev });
    else if (a.start && a.end && a.end > a.start) await ctx.scheduler.runAfter(0, internal.calendar.blocks.move, { blockId: a.id, start: a.start, end: a.end, expectedRev: a.expectedRev });
    else return { ok: false };
    return { ok: true };
  },
});

/**
 * Opportunities (app spec §6.6): the pipeline when their plan carries partnerships, and a
 * grounded teaser when it doesn't. The teaser counts real paid-partnership posts from the
 * accounts she watches for them in the last 30 days (the sampler's `paidPromotion` flag);
 * with none, the count is 0 and the app shows no number. Never invented, never another
 * creator's rows.
 */
/**
 * K1: the kit, for the Deals tab: the photo, the one line (and whether it's approved), the audience
 * switch, the headline numbers per platform, the link, and the per-brand links with "opened". Null
 * below the partnerships plan (the locked Deals screen shows the teaser instead).
 */
export const kit = query({
  args: {},
  handler: async (ctx) => {
    const c = await me(ctx);
    if (!c || !partnershipsOpen(c)) return null;
    const k = await readKitV2(ctx, c);
    const preview = publicView(k);
    const account = await verifiedKitAccount(ctx, c);
    const variants = c.beta ? [] : await ctx.db.query("kitVariants").withIndex("by_creator", (q) => q.eq("creatorId", c._id)).order("desc").take(20);
    const links = [];
    for (const x of variants) {
      const o = (await ctx.db.get(x.opportunityId)) as Doc<"partnershipOpportunities"> | null;
      const status = String((o?.data as { status?: string } | undefined)?.status ?? "closed");
      links.push({ brand: x.brand, url: kitUrl(x.slug), opened: Boolean(x.openedAt), live: !["declined", "closed", "suppressed", "completed"].includes(status) });
    }
    return {
      owner: String(c._id),
      verified: account !== null,
      handle: c.handles.tiktok ?? null,
      contactEmail: preview.contactEmail,
      region: preview.region,
      lane: preview.lane,
      styles: preview.styles,
      brandWork: preview.brandWork,
      samples: preview.platforms.flatMap(p => p.best.map(({ caption, url, views }) => ({ caption, url, views }))),
      link: c.kitLink && kitIsLive(c, account, preview) ? kitUrl(c.kitLink.slug) : null,
      canRevoke: !!c.kitLink,
      photo: k.photo?.url ?? null,
      photoSource: k.photoSetting === "none" ? "none" : k.photo?.source ?? "missing",
      photoWeak: k.photoSetting === "auto" && k.photoCheck?.weak ? k.photoCheck.reason : null,
      oneLine: k.oneLine,
      showAudience: k.showAudience,
      services: k.services,
      platforms: k.platforms.map((p) => ({ platform: p.platform, followers: p.followers, typicalViews: p.normalViews, engagement: p.engagement?.perView ?? null, growth30d: p.growth30d?.net ?? null, hasAudience: Boolean(p.audience), best: p.best.length })),
      brandLinks: links,
    };
  },
});

export const opportunities = query({
  args: {},
  handler: async (ctx) => {
    const c = await me(ctx);
    if (!c) return null;
    const unlocked = partnershipsOpen(c);
    if (c.beta) return {
      unlocked, tier: entitlementsFor(c.plan).tier, unlockTier: "partner" as const, unlockPriceUsd: 0,
      teaser: { paidPostsInLane: 0, accountsPaid: 0, days: 30 },
      brandsInLane: [], opportunities: [], pilot: await pilotDeals(ctx, c),
    };
    const since = Date.now() - 30 * 86_400_000;
    const tracked = ((await ctx.db.query("trackedAccounts").withIndex("by_creator", (q) => q.eq("creatorId", c._id)).collect()) as Doc<"trackedAccounts">[]).filter((t) => t.status === "active");
    const paidPosts = new Set<string>();
    const paidAccounts = new Set<string>();
    const paid: Array<{ platform: string; postId: string; authorHandle: string; mentions: string[]; sampledAt: number }> = [];
    for (const t of tracked) {
      const rows = (await ctx.db.query("observations").withIndex("by_author", (q) => q.eq("platform", t.platform).eq("authorHandle", t.handle).gte("sampledAt", since)).take(200)) as Doc<"observations">[];
      for (const r of rows) {
        if (!r.paidPromotion) continue;
        paidPosts.add(`${r.platform}:${r.postId}`);
        paidAccounts.add(`${r.platform}:${r.authorHandle}`);
        paid.push({ platform: r.platform, postId: r.postId, authorHandle: r.authorHandle, mentions: r.mentions ?? [], sampledAt: r.sampledAt });
      }
    }
    const rows = unlocked ? ((await ctx.db.query("partnershipOpportunities").withIndex("by_creator", (q) => q.eq("creatorId", c._id)).order("desc").take(100)) as Doc<"partnershipOpportunities">[]) : [];
    return {
      unlocked,
      tier: entitlementsFor(c.plan).tier,
      unlockTier: "partner" as const,
      unlockPriceUsd: TIERS.partner.priceUsd,
      teaser: { paidPostsInLane: paidPosts.size, accountsPaid: paidAccounts.size, days: 30 },
      // B6 signal 1: real brands seen paying creators she watches for them (named, never invented).
      brandsInLane: brandsPaying(paid).slice(0, 5),
      opportunities: rows.map((r) => {
        const o = r.data as { brand?: string; campaign?: string; type?: string; fit?: string; status?: string; route?: string; compensation?: string; deadline?: number; assessment?: { verdict?: string } };
        return {
          id: r._id,
          brand: String(o.brand ?? r.brandDomain),
          campaign: String(o.campaign ?? ""),
          type: String(o.type ?? "unknown"),
          fit: String(o.fit ?? ""),
          status: String(o.status ?? "discovered"),
          verdict: String(o.assessment?.verdict ?? "investigate"),
          route: String(o.route ?? "unknown"),
          compensation: String(o.compensation ?? ""),
          deadline: typeof o.deadline === "number" ? o.deadline : null,
          updatedAt: r.updatedAt,
        };
      }),
    };
  },
});

// ------------------------------------------------------------------ analytics (app)

type Fields = Record<string, number | null>;

/** The numbers a post actually has, per basis, and nothing it doesn't. Pure. */
function postNumbersView(p: Doc<"ownPosts">, siblings: Doc<"ownPosts">[], now: number, cover: string | null = null) {
  const n = numbersFor(p, siblings, now);
  // Never present a private reading as a second, independently observed public count.
  const reported = connectedFrom(p);
  const c = freshConnected(reported,now) ? reported : null;
  const publicCounts: Fields = p.source === "zernio" ? {views:null,likes:null,comments:null,shares:null,saves:null} : { views: p.metrics.views, likes: p.metrics.likes, comments: p.metrics.comments, shares: p.metrics.shares, saves: p.metrics.saves ?? null };
  const connected: Fields | null = c
    ? { views: c.views, likes: c.likes, comments: c.comments, shares: c.shares, saves: c.saves, reach: c.reach, impressions: c.impressions, follows: c.follows, avgWatchMs: c.avgWatchMs, skipRatePct: c.skipRatePct, durationSec: c.durationSec, completionRate: c.completionRate, retentionAt3s:p.contentType==="video" ? c.retentionAt3s ?? null : null, profileViews: c.profileViews }
    : null;
  // A1: TikTok's own splits, as labelled shares for the app (biggest first); null when TikTok reported none.
  const shareList = (m: Record<string, number> | null, words: Record<string, string>) => (m ? Object.entries(m).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: words[k] ?? k, share: v })) : null);
  return {
    id: p._id,
    url: p.url,
    platform: p.platform,
    createTime: p.createTime,
    contentType: p.contentType,
    cover,
    caption: clip(p.caption, 300),
    publicCounts,
    promoted:p.promotedAt!==undefined,
    promotionRevision:p.promotionChangedAt??p.promotedAt??0,
    publicAsOf: p.metricsAsOf,
    connected,
    connectedAsOf: c?.asOf ?? null,
    headline: n.headline,
    multiple: n.multiple,
    derived: n.derived ? { distribution: n.derived.distribution, reachMultiple: n.derived.reachMultiple, engagementPerReach: n.derived.engagementPerReach, retention: n.derived.retention, diagnosis: n.derived.diagnosis, basis: n.derived.basis } : null,
    read: n.derived && n.derived.diagnosis !== "unknown" ? DIAGNOSIS_WORDS[n.derived.diagnosis] : null,
    shape: n.shape,
    cannotKnow: n.cannotKnow,
    viewSources: shareList(c?.viewSources ?? null, { forYou: "For You", follow: "Following", search: "Search", personalProfile: "Your profile", sound: "Sound page", directMessage: "Messages", other: "Other" }),
    viewerTypes: shareList(c?.viewerTypes ?? null, { follower: "Followers", nonFollower: "Not following yet", newViewer: "New viewers", returnViewer: "Returning viewers" }),
  };
}

/** The detail, its comparison set and the overview must all see the same
 * posts. Check identity before resolving a shared cover or computing a read. */
async function appPosts(ctx: QueryCtx, c: Doc<"creators">) {
  const conn = await connectionFor(ctx, c._id);
  const grant = granted(conn, c);
  const visible = c.beta ? await visiblePost(ctx, c, conn) : null;
  return {
    conn, grant,
    one: (row: Doc<"ownPosts">) => visible ? visible(row) : postForGrant(row, grant, conn?.zernioCleanupPending),
    recent: async () => {
      const rows = await ctx.db.query("ownPosts").withIndex("by_creator", q => q.eq("creatorId", c._id))
        .order("desc").take(40);
      return visible ? rows.map(visible).filter((p): p is Doc<"ownPosts"> => !!p)
        : postsForGrant(rows, grant, conn?.zernioCleanupPending);
    },
  };
}

/**
 * Analytics overview for the app: each platform's account (connected or public-only,
 * followers now and ~30 days ago from Zernio's daily snapshots) and the recent posts with
 * their honest headline number. Only what Zernio / the public counts actually give; every
 * number keeps its basis. Scoped to the signed-in creator.
 */
export const analytics = query({
  args: {},
  handler: async (ctx) => {
    const c = await me(ctx);
    if (!c || (c.beta && c.plan.status === "deleting")) return null;
    const now = Date.now();
    const { conn, grant, recent } = await appPosts(ctx, c);
    const posts = await recent();
    const snaps = (await ctx.db.query("followerSnapshots").withIndex("by_creator_day", (q) => q.eq("creatorId", c._id)).order("desc").take(400)) as Doc<"followerSnapshots">[];
    const platforms = enabledPlatforms().filter(pl => c.handles[pl] || grant?.platform===pl || posts.some(p => p.platform === pl));
    const monthAgo = now - 30 * 86_400_000;
    return {
      experiment: experiment(posts.filter(p => p.promotedAt === undefined &&
        (p.source !== "zernio" || freshConnected(p.connected ?? null,now))),now),
      accounts: platforms.map((pl) => {
        const connected = grant?.platform === pl;
        const id = grant?.accountId ?? (c.handles[pl] ? `public:${pl}:${c.handles[pl]}` : null);
        const mine = snaps.filter(s => s.platform === pl && s.accountId === id && s.at <= now)
          .sort((x,y) => y.day.localeCompare(x.day));
        const latest = mine[0]?.at >= now - 7*86_400_000 ? mine[0] : null;
        const past = latest ? mine.find(s => s.at <= monthAgo && s.at >= monthAgo - 7*86_400_000) ?? null : null;
        const cards = appCards(pl,connected,{snaps:mine},now);
        return {
          platform: pl,
          handle: grant?.username ?? c.handles[pl] ?? null,
          connected,
          needsReconnect: conn?.status === "needs_reconnect",
          followers: latest?.followers ?? null,
          followersAsOf: latest?.at ?? null,
          followers30dAgo: past?.followers ?? null,
          posts: posts.filter((p) => p.platform === pl).length,
          accountType: c.accountTypes?.[pl] ?? null,
          setup: setupAdvice(pl, c.accountTypes?.[pl] ?? null),
          growth: cards.growth,
          profile: cards.profile,
          audience: cards.audience,
        };
      }),
      posts: await Promise.all(posts.slice(0, 30).map(async (p) => {
        const v = postNumbersView(p, posts, now, await mediaUrl(ctx, p.platform, "cover", coverKey(p.platform, p.url, p.postId)));
        return { id: v.id, promoted:v.promoted, url: v.url, platform: v.platform, createTime: v.createTime, contentType: v.contentType, cover: v.cover, headline: v.headline, multiple: v.multiple, diagnosis: v.derived?.diagnosis ?? null };
      })),
    };
  },
});

/** One post's full numbers for the app, with its basis, its age, her read, and what the platform hides. */
export const post = query({
  args: { id: v.id("ownPosts") },
  handler: async (ctx, a) => {
    const c = await me(ctx);
    if (!c) return null;
    const p = (await ctx.db.get(a.id)) as Doc<"ownPosts"> | null;
    if (!p || p.creatorId !== c._id) return null; // another creator's post is not found, not forbidden
    const { one, recent } = await appPosts(ctx, c);
    const visible = one(p);
    if (!visible) return null;
    const cover = await mediaUrl(ctx, visible.platform, "cover", coverKey(visible.platform, visible.url, visible.postId));
    return postNumbersView(visible, await recent(), Date.now(), cover);
  },
});

/** Is this idea or post theirs? For the app-link tool: no link to a foreign or made-up object. */
export const ownsObject = internalQuery({
  args: { creatorId: v.id("creators"), kind: v.union(v.literal("idea"), v.literal("post")), id: v.string() },
  handler: async (ctx, a): Promise<boolean> => {
    if (a.kind === "idea") {
      const id = ctx.db.normalizeId("ideas", a.id);
      return !!id && (await ctx.db.get(id))?.creatorId === a.creatorId;
    }
    const id = ctx.db.normalizeId("ownPosts", a.id);
    const post = id ? await ctx.db.get(id) : null;
    if (post?.creatorId !== a.creatorId) return false;
    const c = await ctx.db.get(a.creatorId);
    return !!c && (!c.beta || !!(await visiblePost(ctx, c))(post));
  },
});

/** One idea for the app's deep link (/o/idea/<id>): theirs, or null ("this changed / not found"). */
export const idea = query({
  args: { id: v.string() },
  handler: async (ctx, a) => {
    const c = await me(ctx);
    if (!c) return null;
    const id = ctx.db.normalizeId("ideas", a.id);
    const i = id ? ((await ctx.db.get(id)) as Doc<"ideas"> | null) : null;
    if (!i || i.creatorId !== c._id) return null;
    return {
      ...projectView(i), id: i._id, status: i.status, saved: Boolean(i.savedAt), unseen: isUnseen(i, Date.now()), reaction: i.reaction ?? null, newForYou: Boolean(i.newForYou), features: i.features ?? null, fitWhy: i.fitWhy,
      evidenceLinks: i.evidenceLinks, version: i.version as { hook?: string; onScreenText?: string; lengthSec?: number; sound?: string } | null, messageText: i.messageText,
      sentAt: i.sentAt ?? null, postedAt: i.postedAt ?? null, matchedPostId: i.matchedPostId ?? null,
      evidenceCovers: await Promise.all(i.evidenceLinks.map((l) => coverForUrl(ctx, l))),
    };
  },
});
