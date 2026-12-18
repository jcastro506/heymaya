/**
 * Filming blocks (plan §12.5, §11.3 `calendar` tool). `propose` never writes to
 * Google. The write happens only after the creator's explicit yes, and the mutation
 * that records an external event id refuses without a `consentAt`: the named test
 * "calendar write without a consent row is impossible" lives at that mutation, not
 * in a prompt. Every event Maya writes carries her marker and is reversible.
 */

import { v } from "convex/values";
import { deviceBusyOf } from "./device";
import { eventDescription, eventSummary, ideaForEvent } from "./eventBody";
import { internalAction, internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { ensureAccessToken, reportGoogleFailure, type CalendarAccess } from "./oauth";
import { connectionFor, currentGrant, generation, usable } from "./googleAccess";
import { createEvent, deleteEvent, patchEvent, GoogleCalendarApiError } from "../integrations/google/calendar";
import { formatLocal } from "./time";
import { clip, clipWords } from "../lib/clip";
import { liveBlocks, retireMootFor } from "./liveness";
import { phoneMenu } from "../core/burst";

const KIND = v.union(v.literal("film"), v.literal("edit"), v.literal("post"));

export const propose = internalMutation({
  args: { creatorId: v.id("creators"), kind: KIND, start: v.number(), end: v.number(), title: v.string(), ideaId: v.optional(v.id("ideas")) },
  handler: async (ctx, a): Promise<Id<"calendarBlocks">> => {
    if (!(a.end > a.start)) throw new Error("block must end after it starts");
    return await ctx.db.insert("calendarBlocks", { creatorId: a.creatorId, kind: a.kind, start: a.start, end: a.end, title: clipWords(a.title, 80), ideaId: a.ideaId, status: "proposed", createdAt: Date.now() });
  },
});

export const byId = internalQuery({
  args: { blockId: v.id("calendarBlocks") },
  handler: async (ctx, a): Promise<Doc<"calendarBlocks"> | null> => (await ctx.db.get(a.blockId)) as Doc<"calendarBlocks"> | null,
});

/** A tap can outlive both the original message and its session. */
export const fromButton = internalQuery({
  args: { creatorId: v.id("creators"), id: v.string() },
  handler: async (ctx, a) => {
    const id = ctx.db.normalizeId("calendarBlocks", a.id);
    const b = id ? await ctx.db.get(id) : null;
    return b?.creatorId === a.creatorId && b.status !== "deleted" ? b : null;
  },
});

/** What the event should say: the block's idea and the creator's clock. */
export const eventContext = internalQuery({
  args: { blockId: v.id("calendarBlocks") },
  handler: async (ctx, a): Promise<{ idea: Doc<"ideas"> | null; timezone: string } | null> => {
    const b = (await ctx.db.get(a.blockId)) as Doc<"calendarBlocks"> | null;
    if (!b) return null;
    const idea = b.ideaId ? ((await ctx.db.get(b.ideaId)) as Doc<"ideas"> | null) : null;
    const c = (await ctx.db.get(b.creatorId)) as Doc<"creators"> | null;
    return { idea: idea && idea.creatorId === b.creatorId ? idea : null, timezone: c?.timezone ?? "UTC" };
  },
});

/** The live events for an idea: booked, written to Google, not deleted. */
export const liveForIdea = internalQuery({
  args: { creatorId: v.id("creators"), ideaId: v.id("ideas") },
  handler: async (ctx, a): Promise<Doc<"calendarBlocks">[]> => {
    const rows = (await ctx.db.query("calendarBlocks").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId).gte("start", Date.now())).collect()) as Doc<"calendarBlocks">[];
    return rows.filter((b) => b.ideaId === a.ideaId && b.consentAt && b.externalEventId && b.status !== "deleted");
  },
});

/**
 * The idea changed (a hook edited by text, a shot list written): every event booked for it gets
 * the new words. Times untouched. Best effort per event; a failure is a named reason, never a throw.
 */
export const refreshForIdea = internalAction({
  args: { creatorId: v.id("creators"), ideaId: v.id("ideas") },
  handler: async (ctx, a): Promise<{ refreshed: number; reason?: string }> => {
    const blocks = await ctx.runQuery(internal.calendar.blocks.liveForIdea, { creatorId: a.creatorId, ideaId: a.ideaId });
    if (!blocks.length) return { refreshed: 0, reason: "no booked event for this idea" };
    const conn = await ctx.runQuery(internal.calendar.oauth.connection, { creatorId: a.creatorId });
    if (!usable(conn)) return { refreshed: 0, reason: "calendar not connected" };
    let refreshed = 0;
    for (const b of blocks) {
      const c = await ctx.runQuery(internal.calendar.blocks.eventContext, { blockId: b._id });
      if (!c) continue;
      let access: CalendarAccess | undefined;
      try {
        access = await ensureAccessToken(ctx, conn);
        const token = access.token;
        if (!(await ctx.runQuery(internal.calendar.blocks.writeAllowed, {
          blockId: b._id, grant: generation(conn), rev: b.rev ?? 0, event: b.externalEventId,
        }))) continue;
        await patchEvent(token, { calendarId: b.calendarId ?? conn.calendarIds?.[0] ?? "primary", eventId: b.externalEventId!, timeZone: c.timezone, summary: eventSummary(b.kind, b.title), description: eventDescription({ kind: b.kind, idea: ideaForEvent(c.idea), title: b.title }) });
        refreshed += 1;
      } catch (e) {
        if (access && e instanceof GoogleCalendarApiError) await reportGoogleFailure(ctx, access.used, e);
      }
    }
    return { refreshed };
  },
});

/** Booked sessions ahead that Google doesn't have yet: their yes is on the row, the event isn't. */
export const unwritten = internalQuery({
  args: { creatorId: v.id("creators"), now: v.number() },
  handler: async (ctx, a): Promise<Id<"calendarBlocks">[]> => {
    const rows = (await ctx.db.query("calendarBlocks").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId).gte("start", a.now).lte("start", a.now + 21 * 86_400_000)).take(200)) as Doc<"calendarBlocks">[];
    const live = new Set((await liveBlocks(ctx, a.creatorId, rows)).map((b) => String(b._id)));
    return rows.filter((b) => live.has(String(b._id)) && b.consentAt && !b.externalEventId && b.status !== "deleted" && b.end > a.now).map((b) => b._id);
  },
});

/**
 * Google just connected (2026-11-02): what they'd already booked goes onto it, so nothing they said yes to is
 * missing there. The iPhone copies come off on the app's next sync (calendar/device: Google owns the writes).
 */
export const backfillGoogle = internalAction({
  args: { creatorId: v.id("creators"), grant: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ written: number; failed: number }> => {
    const ids = await ctx.runQuery(internal.calendar.blocks.unwritten, { creatorId: a.creatorId, now: Date.now() });
    let written = 0, failed = 0;
    for (const blockId of ids) {
      const r = await ctx.runAction(internal.calendar.blocks.confirm, { blockId, grant: a.grant });
      if (r.ok) written++; else failed++;
    }
    return { written, failed };
  },
});

/** Their yes, as a row. Idempotent. */
export const consent = internalMutation({
  args: { blockId: v.id("calendarBlocks"), phoneApproval: v.optional(v.id("messages")) },
  handler: async (ctx, a): Promise<null | "phone choice no longer current" | "phone proposal changed"> => {
    const b = (await ctx.db.get(a.blockId)) as Doc<"calendarBlocks"> | null;
    if (!b) throw new Error("block not found");
    if (a.phoneApproval) {
      // Read the prompt, the tap, their pairing and any newer feedback in
      // the same transaction as consent. No phone authority crosses accounts.
      const selection = await ctx.db.get(a.phoneApproval);
      if (!selection || selection.creatorId !== b.creatorId || selection.direction !== "in" ||
          selection.kind !== "button" || selection.surface !== "imessage" ||
          selection.body !== `block:${a.blockId}:yes` ||
          !await phoneMenu(ctx, b.creatorId, Date.now(), selection.ts, selection))
        return "phone choice no longer current";
      if (b.status !== "proposed" || (b.rev ?? 0) !== 0 || b.start <= Date.now()) return "phone proposal changed";
    }
    if (!b.consentAt) await ctx.db.patch(a.blockId, { consentAt: Date.now() });
    return null;
  },
});

/** Last local check before sending a write to Google. The block, consent,
 * remote event and active Google grant must all still match the decision. */
export const writeAllowed = internalQuery({
  args: { blockId: v.id("calendarBlocks"), grant: v.string(), rev: v.number(), event: v.optional(v.string()) },
  handler: async (ctx, a): Promise<boolean> => {
    const b = await ctx.db.get(a.blockId);
    if (!b?.consentAt || b.status === "deleted" || staleRev(b.rev, a.rev) || b.externalEventId !== a.event) return false;
    const conn = await connectionFor(ctx, b.creatorId);
    if (!usable(conn) || conn.calendarIds?.length === 0) return false;
    // Completed blocks can retain historical event IDs. Never use those IDs
    // against another account or a calendar the creator has since deselected.
    if (a.event && b.calendarId && !(conn.calendarIds ?? ["primary"]).includes(b.calendarId)) return false;
    if (a.event && (!b.calendarId || b.calendarId === "primary") && b.start < Date.now()) return false;
    return await currentGrant(ctx, b.creatorId, a.grant);
  },
});

export const recordExternal = internalMutation({
  args: {
    blockId: v.id("calendarBlocks"), externalEventId: v.string(), calendarId: v.string(),
    grant: v.optional(v.string()), expectedRev: v.optional(v.number()),
  },
  handler: async (ctx, a): Promise<boolean> => {
    const b = await ctx.db.get(a.blockId);
    if (!b) return false;
    if (!b.consentAt) throw new Error("calendar write without consent");
    if (b.status === "deleted" || staleRev(b.rev, a.expectedRev) ||
        (a.grant !== undefined && !(await currentGrant(ctx, b.creatorId, a.grant)))) return false;
    if (b.externalEventId) return b.externalEventId === a.externalEventId;
    await ctx.db.patch(a.blockId, { externalEventId: a.externalEventId, calendarId: a.calendarId, status: "confirmed", rev: (b.rev ?? 0) + 1 });
    return true;
  },
});

export const setStatus = internalMutation({
  args: {
    blockId: v.id("calendarBlocks"), status: v.union(v.literal("proposed"), v.literal("confirmed"), v.literal("moved"), v.literal("deleted")),
    start: v.optional(v.number()), end: v.optional(v.number()), grant: v.optional(v.string()), expectedRev: v.optional(v.number()),
  },
  handler: async (ctx, a): Promise<boolean> => {
    const { blockId, grant, expectedRev, ...rest } = a;
    const b = await ctx.db.get(blockId);
    if (!b || staleRev(b.rev, expectedRev) || (grant !== undefined && !(await currentGrant(ctx, b.creatorId, grant)))) return false;
    await ctx.db.patch(blockId, { ...rest, rev: (b?.rev ?? 0) + 1 });
    if (a.status === "deleted" && b.kind === "film" && b.ideaId) await retireMootFor(ctx, b.creatorId, b.ideaId);
    return true;
  },
});

/** Pure: a write decided on revision `expected` may go ahead only if nothing changed since. */
export function staleRev(current: number | undefined, expected: number | undefined): boolean {
  return expected !== undefined && (current ?? 0) !== expected;
}

export const CHANGED = "that block just changed (they may have moved it in the app); read week_plan again before touching it";

/** The creator said yes: consent row first, then the Google write, then the id on the row. */
export const confirm = internalAction({
  args: { blockId: v.id("calendarBlocks"), grant: v.optional(v.string()), phoneApproval: v.optional(v.id("messages")) },
  handler: async (ctx, a): Promise<{ ok: true; htmlLink: string; when: string } | { ok: false; reason: string; when: string }> => {
    const b = await ctx.runQuery(internal.calendar.blocks.byId, { blockId: a.blockId });
    if (!b || b.status === "deleted") return { ok: false, reason: "block not found", when: "" };
    if (a.grant !== undefined && !(await ctx.runQuery(internal.calendar.oauth.current, { creatorId: b.creatorId, grant: a.grant }))) {
      return { ok: false, reason: "calendar changed", when: "" };
    }
    const creator = await ctx.runQuery(internal.calendar.sync.creatorTz, { creatorId: b.creatorId });
    const tz = creator?.timezone ?? "UTC";
    const when = formatLocal(b.start, tz);
    if (b.status === "confirmed" && b.externalEventId) return { ok: true, htmlLink: "", when };
    const refused = await ctx.runMutation(internal.calendar.blocks.consent, { blockId: a.blockId, phoneApproval: a.phoneApproval });
    if (refused) return { ok: false, reason: refused, when: "" };
    const conn = await ctx.runQuery(internal.calendar.oauth.connection, { creatorId: b.creatorId });
    if (!usable(conn) || (a.grant !== undefined && generation(conn) !== a.grant)) return { ok: false, reason: "calendar not connected", when };
    const calendarId = conn.calendarIds?.[0] ?? "primary";
    let access: CalendarAccess | undefined;
    try {
      access = await ensureAccessToken(ctx, conn);
      const token = access.token;
      // What they see when they click into it: the idea, the shot list, the post that started it (2026-09-09).
      const c = await ctx.runQuery(internal.calendar.blocks.eventContext, { blockId: a.blockId });
      if (!(await ctx.runQuery(internal.calendar.blocks.writeAllowed, { blockId: b._id, grant: generation(conn), rev: b.rev ?? 0 }))) {
        return { ok: false, reason: CHANGED, when };
      }
      const ev = await createEvent(token, { calendarId, summary: eventSummary(b.kind, b.title), description: eventDescription({ kind: b.kind, idea: ideaForEvent(c?.idea), title: b.title }), start: new Date(b.start).toISOString(), end: new Date(b.end).toISOString(), timeZone: tz });
      const stored = await ctx.runMutation(internal.calendar.blocks.recordExternal, {
        blockId: a.blockId, externalEventId: ev.id, calendarId, grant: generation(conn), expectedRev: b.rev ?? 0,
      });
      if (!stored) {
        await deleteEvent(token, { calendarId, eventId: ev.id }).catch(() => undefined);
        return { ok: false, reason: CHANGED, when };
      }
      return { ok: true, htmlLink: ev.htmlLink, when };
    } catch (e) {
      if (access && e instanceof GoogleCalendarApiError) await reportGoogleFailure(ctx, access.used, e);
      return { ok: false, reason: "calendar write failed", when };
    }
  },
});

export const decline = internalMutation({
  args: { blockId: v.id("calendarBlocks") },
  handler: async (ctx, a): Promise<null> => {
    await ctx.db.patch(a.blockId, { status: "deleted" });
    return null;
  },
});

/** Move a confirmed block; the calendar event follows. */
export const move = internalAction({
  args: { blockId: v.id("calendarBlocks"), start: v.number(), end: v.number(), expectedRev: v.optional(v.number()) },
  handler: async (ctx, a): Promise<{ ok: boolean; reason?: string }> => {
    const b = await ctx.runQuery(internal.calendar.blocks.byId, { blockId: a.blockId });
    if (!b) return { ok: false, reason: "block not found" };
    if (staleRev(b.rev, a.expectedRev)) return { ok: false, reason: CHANGED };
    let grant: string | undefined;
    if (b.externalEventId && b.consentAt) {
      const conn = await ctx.runQuery(internal.calendar.oauth.connection, { creatorId: b.creatorId });
      if (!usable(conn)) return { ok: false, reason: "calendar not connected" };
      grant = generation(conn);
      const creator = await ctx.runQuery(internal.calendar.sync.creatorTz, { creatorId: b.creatorId });
      let access: CalendarAccess | undefined;
      try {
        access = await ensureAccessToken(ctx, conn);
        const token = access.token;
        if (!(await ctx.runQuery(internal.calendar.blocks.writeAllowed, {
          blockId: b._id, grant, rev: b.rev ?? 0, event: b.externalEventId,
        }))) return { ok: false, reason: CHANGED };
        await patchEvent(token, { calendarId: b.calendarId ?? conn.calendarIds?.[0] ?? "primary", eventId: b.externalEventId, start: new Date(a.start).toISOString(), end: new Date(a.end).toISOString(), timeZone: creator?.timezone ?? "UTC" });
      } catch (e) {
        if (access && e instanceof GoogleCalendarApiError) await reportGoogleFailure(ctx, access.used, e);
        return { ok: false, reason: "calendar move failed" };
      }
    }
    if (!(await ctx.runMutation(internal.calendar.blocks.setStatus, {
      blockId: a.blockId, status: "moved", start: a.start, end: a.end, grant, expectedRev: b.rev ?? 0,
    }))) return { ok: false, reason: CHANGED };
    // A film put back later takes its edit and post along (product sim, 2026-09-28: "put it back" left the
    // post at its old time, so the post was moot and the "i'll nudge you when it's time to post" never came).
    if (b.kind === "film" && a.start > b.start) {
      const delta = a.start - b.start;
      for (const d of await ctx.runQuery(internal.calendar.blocks.dependents, { blockId: a.blockId, since: b.start })) {
        if (d.start >= a.end) continue; // still after the new shoot: leave it where they put it
        const r = await ctx.runAction(internal.calendar.blocks.move, { blockId: d._id, start: d.start + delta, end: d.end + delta });
        if (r.ok && d.consentAt) await ctx.runAction(internal.calendar.reminders.scheduleFor, { blockId: d._id });
      }
    }
    return { ok: true };
  },
});

/**
 * A booked film or edit block already in that window (product sim, 2026-09-28: she said "locked in" and
 * left two shoots at 5 pm). Post blocks never clash: posting takes a minute. Moot blocks don't count.
 */
export const clash = internalQuery({
  args: { creatorId: v.id("creators"), start: v.number(), end: v.number(), excludeId: v.optional(v.id("calendarBlocks")) },
  handler: async (ctx, a): Promise<{ id: Id<"calendarBlocks">; kind: string; title: string; start: number } | null> => {
    const rows = (await ctx.db.query("calendarBlocks").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId).gte("start", a.start - 6 * 3_600_000).lte("start", a.end)).take(100)) as Doc<"calendarBlocks">[];
    const live = await liveBlocks(ctx, a.creatorId, rows.filter((b) => b._id !== a.excludeId && b.kind !== "post" && b.consentAt && b.start < a.end && b.end > a.start));
    const hit = live[0];
    return hit ? { id: hit._id, kind: hit.kind, title: hit.title.replace(/^(film|edit|post)( \(experiment\))?: /, ""), start: hit.start } : null;
  },
});

/** One of THEIR own events overlapping a time (day sim 2026-10-01: "move it to my dinner with sam" double-booked silently). Private ones count, unnamed. */
export const lifeClash = internalQuery({
  args: { creatorId: v.id("creators"), start: v.number(), end: v.number() },
  handler: async (ctx, a): Promise<{ title: string; start: number; end: number } | null> => {
    const rows = (await ctx.db.query("calendarEvents").withIndex("by_creator_start", (q) => q.eq("creatorId", a.creatorId).gte("start", a.start - 12 * 3_600_000).lte("start", a.end)).take(100)) as Doc<"calendarEvents">[];
    const hit = rows.find((e) => e.status === "active" && !e.allDay && e.start < a.end && e.end > a.start);
    const unnamed = "something private on their calendar";
    if (hit) return { title: hit.class === "private" || hit.calendarId === "device" || !hit.title ? unnamed : hit.title, start: hit.start, end: hit.end };
    const c = await ctx.db.get(a.creatorId);
    const busy = c && deviceBusyOf(c).find(w => w.start < a.end && w.end > a.start);
    return busy ? { title: unnamed, ...busy } : null;
  },
});

/** The edit and post blocks that follow a film block for the same idea (or plan slot), from `since` on. */
export const dependents = internalQuery({
  args: { blockId: v.id("calendarBlocks"), since: v.number() },
  handler: async (ctx, a): Promise<Doc<"calendarBlocks">[]> => {
    const film = (await ctx.db.get(a.blockId)) as Doc<"calendarBlocks"> | null;
    if (!film || (!film.ideaId && !film.planKey)) return [];
    const rows = (await ctx.db.query("calendarBlocks").withIndex("by_creator", (q) => q.eq("creatorId", film.creatorId).gte("start", a.since).lte("start", a.since + 14 * 86_400_000)).take(200)) as Doc<"calendarBlocks">[];
    return rows.filter((r) => r._id !== film._id && r.kind !== "film" && r.status !== "deleted" && (film.ideaId ? r.ideaId === film.ideaId : r.planKey === film.planKey));
  },
});

/** Delete a block; the calendar event goes with it (404 counts as gone). */
export const remove = internalAction({
  args: { blockId: v.id("calendarBlocks"), expectedRev: v.optional(v.number()) },
  handler: async (ctx, a): Promise<{ ok: boolean; reason?: string }> => {
    const b = await ctx.runQuery(internal.calendar.blocks.byId, { blockId: a.blockId });
    if (!b) return { ok: false, reason: "block not found" };
    if (staleRev(b.rev, a.expectedRev)) return { ok: false, reason: CHANGED };
    let grant: string | undefined;
    if (b.externalEventId) {
      const conn = await ctx.runQuery(internal.calendar.oauth.connection, { creatorId: b.creatorId });
      if (usable(conn)) {
        grant = generation(conn);
        let access: CalendarAccess | undefined;
        try {
          access = await ensureAccessToken(ctx, conn);
          const token = access.token;
          if (!(await ctx.runQuery(internal.calendar.blocks.writeAllowed, {
            blockId: b._id, grant, rev: b.rev ?? 0, event: b.externalEventId,
          }))) return { ok: false, reason: CHANGED };
          await deleteEvent(token, { calendarId: b.calendarId ?? conn.calendarIds?.[0] ?? "primary", eventId: b.externalEventId });
        } catch (e) {
          if (access && e instanceof GoogleCalendarApiError) await reportGoogleFailure(ctx, access.used, e);
          return { ok: false, reason: "calendar delete failed" };
        }
      }
    }
    if (!(await ctx.runMutation(internal.calendar.blocks.setStatus, {
      blockId: a.blockId, status: "deleted", grant, expectedRev: b.rev ?? 0,
    }))) return { ok: false, reason: CHANGED };
    return { ok: true };
  },
});

/** Dev: what the event for an idea would say, exactly as Google shows it. */
export const devPreviewEvent = internalQuery({
  args: { ideaId: v.id("ideas"), kind: v.optional(v.union(v.literal("film"), v.literal("edit"), v.literal("post"))) },
  handler: async (ctx, a): Promise<{ summary: string; description: string } | null> => {
    const idea = (await ctx.db.get(a.ideaId)) as Doc<"ideas"> | null;
    if (!idea) return null;
    const kind = a.kind ?? "film";
    const title = `${kind}: ${((idea.version ?? {}) as { hook?: string }).hook ?? (idea.messageText === undefined ? "" : clip(idea.messageText, 40))}`;
    return { summary: eventSummary(kind, title), description: eventDescription({ kind, idea: ideaForEvent(idea), title }) };
  },
});
