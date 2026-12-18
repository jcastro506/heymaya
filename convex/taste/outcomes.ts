/**
 * Learning from what actually happened (plan Sprint 4c).
 *
 * ⚠️ THE GAP THIS FILLS. Every learning path she had depended on the creator DOING
 * something: tapping a heart, saving an idea, saying something worth remembering. The live
 * pilot showed what that costs — nine ideas sent, one taste event, `notes` empty after three
 * days of real conversation — because a creator who mostly asks questions and rarely taps
 * teaches her nothing. Outcomes need no tap. A post either beat their normal or it did not,
 * and that fact is already in a row two days later.
 *
 * Results now update performanceAffinities, separate from the creator's preferences.
 * A flop never rewrites enjoyment. Both signals remain available to the writer.
 */

import { v } from "convex/values";
import { internalAction, internalQuery, type QueryCtx } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { applyEvent, featureKeys, WEIGHTS, type Affinity } from "./affinities";
import { ensureSeparated } from "./separation";
import { canLearn, visiblePost } from "./evidence";

export const OUTCOME = {
  /** Two days of numbers before a post is evidence of anything (§13.7). */
  minAgeHours: 48,
  /** At or above their normal by this much is a win worth learning from. */
  winMultiple: 1.5,
  /** At or below this is a flop worth learning from. Between the two teaches nothing. */
  flopMultiple: 0.6,
  /** How hard the result pushes, relative to the tap that preceded it. A result outranks a tap. */
  winWeight: WEIGHTS.posted,
  flopWeight: -WEIGHTS.posted / 2,
} as const;

export interface Judged { ideaId: Id<"ideas">; ownPostId: Id<"ownPosts">; multiple: number; verdict: "win" | "flop" }

/** Pure: which posted ideas now have a verdict we have not learned from yet. */
export function judgeOutcomes(
  rows: Array<{ ideaId: Id<"ideas">; ownPostId: Id<"ownPosts">; multiple: number | null; postedAt: number; learnedAt?: number | null }>,
  now: number,
): Judged[] {
  const out: Judged[] = [];
  for (const r of rows) {
    if (r.learnedAt != null || !Number.isFinite(r.postedAt) || !Number.isFinite(now)) continue;
    if (r.multiple === null || !Number.isFinite(r.multiple) || r.multiple < 0) continue;
    if (now - r.postedAt < OUTCOME.minAgeHours * 3_600_000) continue;
    if (r.multiple >= OUTCOME.winMultiple) out.push({ ideaId: r.ideaId, ownPostId: r.ownPostId, multiple: r.multiple, verdict: "win" });
    else if (r.multiple <= OUTCOME.flopMultiple) out.push({ ideaId: r.ideaId, ownPostId: r.ownPostId, multiple: r.multiple, verdict: "flop" });
    // Between the two the post is simply normal, and normal teaches nothing.
  }
  return out;
}

async function verdictFor(
  ctx: Pick<QueryCtx, "db">, idea: Doc<"ideas">, visible: Awaited<ReturnType<typeof visiblePost>>, now: number,
): Promise<Judged | null> {
  if (!idea.matchedPostId || !idea.postedAt || idea.status !== "posted" || idea.outcomeLearnedAt !== undefined ||
      (idea.matchConfidence !== undefined && idea.matchConfidence !== "certain")) return null;
  const post = visible(await ctx.db.get(idea.matchedPostId));
  if (!post || post.contentType !== "video" || post.promotedAt !== undefined ||
      !Number.isFinite(post.createTime) || post.createTime < (idea.sentAt ?? idea.createdAt)) return null;
  const links = await ctx.db.query("ideas").withIndex("by_creator_matched", q =>
    q.eq("creatorId", idea.creatorId).eq("matchedPostId", post._id)).take(2);
  if (links.length !== 1 || links[0]._id !== idea._id) return null;

  // The post can be several days old while its sole reading dates from the
  // first five minutes. Require a settled *reading* as well as a settled post.
  const mature = (time: number | null, value: number | null) =>
    time !== null && time >= post.createTime + OUTCOME.minAgeHours * 3_600_000 && time <= now &&
    now - time <= 7 * 86_400_000 &&
    value !== null && Number.isSafeInteger(value) && value >= 0;
  const owner = post.connected;
  const reach = owner?.syncStatus === "synced" && mature(owner.asOf, owner.reach) ? post.reachMultiple : undefined;
  const views = mature(post.metricsAsOf, post.metrics.views) ? post.multiple : undefined;
  const multiple = reach ?? views ?? null;
  return judgeOutcomes([{ ideaId: idea._id, ownPostId: post._id, multiple, postedAt: idea.postedAt }], now)[0] ?? null;
}

export const pending = internalQuery({
  args: { creatorId: v.id("creators"), now: v.number() },
  handler: async (ctx, a): Promise<Judged[]> => {
    const creator = await ctx.db.get(a.creatorId);
    if (!canLearn(creator)) return [];
    const ideas = await ctx.db.query("ideas").withIndex("by_creator_status", q =>
      q.eq("creatorId", a.creatorId).eq("status", "posted")).order("desc").take(60);
    const visible = await visiblePost(ctx, creator);
    const rows: Judged[] = [];
    for (const idea of ideas) {
      const result = await verdictFor(ctx, idea, visible, a.now);
      if (result) rows.push(result);
    }
    return rows;
  },
});

/**
 * Fold one verdict into performance evidence. Preserve the creator's preference score.
 */
export const learn = internalMutation({
  args: { creatorId: v.id("creators"), ideaId: v.id("ideas"), ownPostId: v.optional(v.id("ownPosts")), verdict: v.union(v.literal("win"), v.literal("flop")), multiple: v.number(), now: v.optional(v.number()) },
  handler: async (ctx, a): Promise<{ learned: boolean; keys: string[] }> => {
    const now = a.now ?? Date.now();
    const idea = (await ctx.db.get(a.ideaId)) as Doc<"ideas"> | null;
    const creator = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    if (!idea || !canLearn(creator) || idea.creatorId !== a.creatorId) return { learned: false, keys: [] };
    const current = await verdictFor(ctx, idea, await visiblePost(ctx, creator), now);
    if (!current || current.multiple !== a.multiple || current.verdict !== a.verdict ||
        (a.ownPostId && a.ownPostId !== current.ownPostId)) return { learned: false, keys: [] };
    const clean = await ensureSeparated(ctx, creator);
    const keys = featureKeys(idea.features);
    // Scaled by how far it went: a 4× win teaches more than a 1.6× one, capped so one
    // freak post cannot rewrite their taste.
    const scale = a.verdict === "win" ? Math.min(2, a.multiple / OUTCOME.winMultiple) : Math.min(2, OUTCOME.flopMultiple / Math.max(0.05, a.multiple));
    const weight = (a.verdict === "win" ? OUTCOME.winWeight : OUTCOME.flopWeight) * scale;
    await ctx.db.insert("tasteEvents", { creatorId: a.creatorId, ideaId: a.ideaId, kind: a.verdict === "win" ? "outcome_win" : "outcome_flop", weight, features: keys, at: now });
    if (keys.length) await ctx.db.patch(a.creatorId, { performanceAffinities: applyEvent((clean.performanceAffinities ?? []) as Affinity[], keys, weight, now), updatedAt: now });
    await ctx.db.patch(a.ideaId, { outcomeLearnedAt: now, outcomeMultiple: a.multiple });
    return { learned: true, keys };
  },
});

/** Each page continues as a new bounded job, so neither Convex's read limit
 * nor a long action timeout grows with the total number of creators. */
export const runAll = internalAction({
  args: { now: v.optional(v.number()), cursor: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ creators: number; learned: number }> => {
    const now = a.now ?? Date.now();
    const { ids, next } = await ctx.runQuery(internal.taste.outcomes.creatorsWithPosted, { cursor: a.cursor });
    let learned = 0;
    for (const creatorId of ids) {
      const rows = await ctx.runQuery(internal.taste.outcomes.pending, { creatorId, now });
      for (const r of rows) {
        const done = await ctx.runMutation(internal.taste.outcomes.learn, { creatorId, ...r, now });
        if (done.learned) learned++;
      }
    }
    if (next) await ctx.scheduler.runAfter(0, internal.taste.outcomes.runAll, { now, cursor: next });
    return { creators: ids.length, learned };
  },
});

export const creatorsWithPosted = internalQuery({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ids: Id<"creators">[]; next: string | null}> => {
    const rows = await ctx.db.query("schedule").paginate({cursor: a.cursor ?? null, numItems: 40});
    const ids: Id<"creators">[] = [];
    for (const c of rows.page) {
      if (c.isEval || !["active", "comped", "trialing"].includes(c.status)) continue;
      const posted = await ctx.db.query("ideas").withIndex("by_creator_matched", q =>
        q.eq("creatorId", c.creatorId).gt("matchedPostId", undefined)).first();
      if (posted) ids.push(c.creatorId);
    }
    return { ids, next: rows.isDone ? null : rows.continueCursor };
  },
});
