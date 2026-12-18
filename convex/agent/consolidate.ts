/**
 * Nightly consolidation (plan §15.7 layer 3), the code half: expired notes are
 * tombstoned, and the hour they tend to reply in is learned from their own inbound
 * messages (§13.10 (5) cadence). No model call tonight; the weekly learn-creator
 * rewrite already reads the live notes and folds contradictions in.
 */

import { v } from "convex/values";
import { internalMutation } from "../lib/functions";
import type { Doc } from "../_generated/dataModel";
import { localHourMinute } from "../scout/gate";
import { internal } from "../_generated/api";
import { captureStyle } from "./personalHistory";
import { ensureSeparated } from "../taste/separation";
import { canLearn, validSource } from "../taste/evidence";

/** Dated plans can be followed up on briefly, without assuming the outcome. */
export const afterNoteId = (id: string) => `${id}_after`;
export function pastOf(text: string, endedAt: number): string {
  return `Past plan (${new Date(endedAt).toISOString().slice(0, 10)}, outcome unconfirmed) — ${text}`.slice(0, 240);
}
export const isAfterNote = (n: { id: string }) => n.id.endsWith("_after");

export const maintainPersonal = internalMutation({
  args: { creatorId: v.id("creators"), now: v.optional(v.number()) },
  handler: async (ctx, a) => {
    const creator = await ctx.db.get(a.creatorId);
    if (!canLearn(creator)) return;
    await ensureSeparated(ctx, creator);
    const now = a.now ?? Date.now();
    const previous = await ctx.db.query("personalRecords").withIndex("by_creator_kind", (q) => q.eq("creatorId", creator._id).eq("kind", "style")).first();
    if (!previous) for (const days of [90, 60, 30]) await captureStyle(ctx, creator._id, now - days * 86_400_000);
    await captureStyle(ctx, creator._id, now);
  },
});

export const MIN_REPLIES_FOR_HOUR = 6;

/** Median local hour of their replies over 28 days, or undefined below the floor. Pure. */
export function preferredHour(replyTs: number[], timezone: string): number | undefined {
  if (replyTs.length < MIN_REPLIES_FOR_HOUR) return undefined;
  const hours = replyTs.map((t) => localHourMinute(t, timezone).hour).sort((a, b) => a - b);
  return hours[Math.floor(hours.length / 2)];
}

/**
 * S0 #1: fans out, one mutation per creator. This loaded every full creator document in one
 * mutation (past 16 MiB at ~1,000 creators), and its note counter was shared across the loop,
 * so one creator's expired note made it rewrite the notes of every creator after them.
 */
export const nightly = internalMutation({
  args: { now: v.optional(v.number()), cursor: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ creators: number }> => {
    const now = a.now ?? Date.now();
    const page = await ctx.db.query("schedule").paginate({ cursor: a.cursor ?? null, numItems: 100 });
    const rows = page.page.filter(r => !r.isEval && ["trialing", "comped", "active"].includes(r.status));
    for (const r of rows) {
      await ctx.scheduler.runAfter(0, internal.agent.consolidate.maintainPersonal, { creatorId: r.creatorId, now });
      await ctx.scheduler.runAfter(0, internal.agent.consolidate.consolidateOne, { creatorId: r.creatorId, now });
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.agent.consolidate.nightly, { now, cursor: page.continueCursor });
    return { creators: rows.length };
  },
});

export const consolidateOne = internalMutation({
  args: { creatorId: v.id("creators"), now: v.number() },
  handler: async (ctx, a): Promise<{ expiredNotes: number; hoursLearned: number }> => {
    const now = a.now;
    const c = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    if (!c || c.plan.status === "deleting") return { expiredNotes: 0, hoursLearned: 0 };
    let expiredNotes = 0, hoursLearned = 0;
    {
      const patch: Partial<Doc<"creators">> = {};
      const lasting: Doc<"creators">["notes"] = [];
      const notes = (c.notes ?? []).map((n) => {
        // §21.5 callbacks: a running bit never expires on its own; only "forget that" ends one.
        if (!n.tombstonedAt && n.expiresHint && n.expiresHint <= now && (!n.confirmedAt || n.kind === "life") && n.kind !== "bit") {
          expiredNotes++;
          // A proposed move, launch or race does not prove that it happened.
          const until = n.expiresHint + 42 * 86_400_000;
          const after = n.kind === "life" ? pastOf(n.text, n.expiresHint) : undefined;
          if (after && until > now && !c.notes.some(m => m.id === afterNoteId(n.id))) {
            lasting.push({ id: afterNoteId(n.id), text: after, kind: "fact", sourceMessageId: n.sourceMessageId,
              at: n.expiresHint, expiresHint: until });
          }
          return { ...n, tombstonedAt: now };
        }
        return n;
      });
      notes.push(...lasting);
      if (expiredNotes) patch.notes = notes.slice(-60);
      const inbound = (await ctx.db.query("messages").withIndex("by_creator_and_ts", (q) => q.eq("creatorId", c._id).gte("ts", now - 28 * 86_400_000).lte("ts", now)).order("desc").take(600)) as Doc<"messages">[];
      const hour = preferredHour(inbound.filter(m => validSource(c, m) && (m.kind ?? "inbound") === "inbound").map((m) => m.ts), c.timezone);
      if (hour !== c.preferredSendHour) {
        patch.preferredSendHour = hour;
        if (hour !== undefined) hoursLearned++;
      }
      if (Object.keys(patch).length) await ctx.db.patch(c._id, { ...patch, updatedAt: now });
    }
    return { expiredNotes, hoursLearned };
  },
});
