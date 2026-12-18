/**
 * Taste events (plan §13.10 (1)): the write path every hook calls. One row per signal,
 * the idea's status updated where the event implies one, and the creator's affinities
 * folded forward in the same transaction. A model never calls this; code does, at the
 * moment the creator acts.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalQuery } from "../_generated/server";
import { internalMutation, mutation } from "../lib/functions";
import type { Doc, Id } from "../_generated/dataModel";
import { applyEvent, featureKeys, TASTE, WEIGHTS } from "./affinities";
import { creatorForIdentity } from "../core/identity";
import { ensureSeparated, isOutcome } from "./separation";
import { applyIdeaAct } from "../core/ideaActs";
import { validSource } from "./evidence";
import { retireMootFor } from "../calendar/liveness";

const STATUS_FOR: Record<string, Doc<"ideas">["status"] | undefined> = { posted: "posted", heart: "hearted", notme: "passed", thumbs_down: "passed", ignored: "expired" };

export const record = internalMutation({
  args: {
    creatorId: v.id("creators"),
    kind: v.string(),
    direct: v.optional(v.boolean()), // same transaction as the action in ideaActs
    ideaId: v.optional(v.id("ideas")),
    messageId: v.optional(v.id("messages")),
    weight: v.optional(v.number()), // accepted for queued pre-migration calls, never a source of truth
    extraKeys: v.optional(v.array(v.string())), // features known only to the caller (a block's hour, an account)
    reaction: v.optional(v.string()),
  },
  handler: async (ctx, a): Promise<{ ok: boolean; reason?: string; eventId?: Id<"tasteEvents"> }> => {
    let creator = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    if (!creator || creator.plan.status === "deleting") return { ok: false, reason: "creator not found" };
    if (isOutcome(a.kind)) return { ok: false, reason: "a result needs verified post evidence" };
    const source = a.messageId ? await ctx.db.get(a.messageId) : null;
    if (a.messageId) {
      if (!validSource(creator, source)) return { ok: false, reason: "invalid message source" };
      const previous = await ctx.db.query("tasteEvents").withIndex("by_creator_message", q =>
        q.eq("creatorId", a.creatorId).eq("messageId", a.messageId))
        .filter(q => q.eq(q.field("ideaId"), a.ideaId)).first();
      if (previous) return { ok: false, reason: "feedback already handled" };
    }
    let idea: Doc<"ideas"> | null = null;
    if (a.ideaId) {
      idea = (await ctx.db.get(a.ideaId)) as Doc<"ideas"> | null;
      if (!idea || idea.creatorId !== a.creatorId) return { ok: false, reason: "idea is not theirs" }; // cross-tenant guard
    }
    if (source && !["shotlist", "frames"].includes(a.kind) &&
        idea?.feedbackChangedAt !== undefined && source.ts < idea.feedbackChangedAt)
      return { ok: false, reason: "superseded feedback" };
    const baseWeight = WEIGHTS[a.kind];
    if (!Object.hasOwn(WEIGHTS, a.kind) || !Number.isFinite(baseWeight))
      return { ok: false, reason: "unknown feedback" };
    if (idea && ["save", "posted", "heart", "notme", "thumbs_down", "ignored"].includes(a.kind)) {
      if (a.kind === "save" && !a.direct && !a.messageId && idea.savedAt === undefined)
        return { ok: false, reason: "save was undone" };
      if (a.kind === "posted" && idea.status !== "posted")
        return { ok: false, reason: "no confirmed post" };
      const prior = await ctx.db.query("tasteEvents").withIndex("by_creator_idea", q =>
        q.eq("creatorId", a.creatorId).eq("ideaId", idea!._id).eq("kind", a.kind)).first();
      if (prior) return { ok: true, eventId: prior._id };
    }
    creator = await ensureSeparated(ctx, creator);
    // An explore idea (§13.10 (6)): ignoring it costs nothing, taking it counts double.
    const weight = idea?.newForYou ? (baseWeight < 0 ? (a.kind === "ignored" ? 0 : baseWeight) : baseWeight * 2) : baseWeight;
    const keys = Array.from(new Set([...featureKeys(idea?.features), ...(a.extraKeys ?? [])]));
    const now = Date.now();
    const eventId = await ctx.db.insert("tasteEvents", { creatorId: a.creatorId, ideaId: a.ideaId, messageId: a.messageId, kind: a.kind, weight, features: keys, at: now });
    if (keys.length && weight !== 0) {
      await ctx.db.patch(a.creatorId, { affinities: applyEvent(creator.affinities, keys, weight, now), updatedAt: now });
    }
    if (idea) {
      const status = STATUS_FOR[a.kind];
      const patch: Partial<Doc<"ideas">> = {};
      if (["save", "notme", "heart", "thumbs_down", "posted"].includes(a.kind)) patch.feedbackChangedAt = source?.ts ?? now;
      // A stronger fact never regresses: posted stays posted.
      if (status && idea.status !== "posted" && !(status === "expired" && idea.status !== "sent")) patch.status = status;
      if (patch.status === "passed") patch.suggestedPostId = undefined;
      if (a.kind === "posted") patch.postedAt = idea.postedAt ?? now;
      if (a.kind === "save") patch.savedAt = idea.savedAt ?? now;
      if (a.reaction) patch.reaction = a.reaction;
      if (Object.keys(patch).length) await ctx.db.patch(idea._id, patch);
      if (patch.status === "passed" && !a.direct) await retireMootFor(ctx, creator._id, idea._id);
    }
    return { ok: true, eventId };
  },
});

/** The last N events, for the profile writer and Settings. */
export const recent = internalQuery({
  args: { creatorId: v.id("creators"), limit: v.optional(v.number()) },
  handler: async (ctx, a): Promise<Doc<"tasteEvents">[]> =>
    (await ctx.db.query("tasteEvents").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).order("desc").take(a.limit ?? 20)) as Doc<"tasteEvents">[],
});

/** Ideas sent more than 72 h ago with no sign of life expire, and the silence is an event (§13.10 `ignored`). */
export const expireIgnored = internalMutation({
  args: { now: v.optional(v.number()), cursor: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ expired: number }> => {
    const now = a.now ?? Date.now();
    const cutoff = now - TASTE.ignoreAfterHours * 3_600_000;
    // An old saved project can stay open forever. Page past it without
    // repeatedly scanning the first 200 saved items or starving other people.
    const stale = await ctx.db.query("ideas").withIndex("by_status_created", q =>
      q.eq("status", "sent").lt("createdAt", cutoff)).paginate({ cursor: a.cursor ?? null, numItems: 100 });
    let expired = 0;
    for (const idea of stale.page) {
      if (!idea.sentAt || idea.project || idea.savedAt || Math.max(idea.sentAt, idea.feedbackChangedAt ?? 0) > cutoff) continue;
      const touched = await ctx.db.query("tasteEvents").withIndex("by_creator_idea", q =>
        q.eq("creatorId", idea.creatorId).eq("ideaId", idea._id)).first();
      if (!touched) {
        // An expiry is useful for measuring workload. It says nothing about preference.
        await ctx.db.insert("tasteEvents", { creatorId: idea.creatorId, ideaId: idea._id, kind: "ignored",
          weight: 0, features: [], at: now });
      }
      await ctx.db.patch(idea._id, { status: "expired", suggestedPostId: undefined });
      expired++;
    }
    if (!stale.isDone) await ctx.scheduler.runAfter(0, internal.taste.events.expireIgnored, { now, cursor: stale.continueCursor });
    return { expired };
  },
});

/** Their own "posted it" from the Ideas tab: the strongest signal, self-reported. */
export const markPosted = mutation({
  args: { ideaId: v.id("ideas") },
  handler: async (ctx, a): Promise<{ ok: boolean }> => {
    const c = await creatorForIdentity(ctx);
    if (!c) return { ok: false };
    // I1: the one idea-act path, shared with her chat tools.
    return { ok: (await applyIdeaAct(ctx, c._id, a.ideaId, "posted", { origin: "app" })).ok };
  },
});
