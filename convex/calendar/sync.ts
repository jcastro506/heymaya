import { clip } from "../lib/clip";
/**
 * The calendar read (plan §12.5, §13.8 calendar rail). Every 30 minutes, for every
 * connected calendar: the next twenty-one days, classified, stored as the five fields
 * we keep, and a `calendar` signal for each filmable event at least two days out.
 *
 * Classification is code first (private keywords → `private`, recurring → `routine`)
 * and the screener model for the rest. A private event keeps no title and is never
 * referenced anywhere. Maya's own blocks are recognised by their extended property
 * and skipped, so she never proposes filming around her own filming block.
 */

import { v } from "convex/values";
import { internalAction, internalQuery, type ActionCtx } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { callModel } from "../core/llm";
import { REGISTRY } from "../agent/registry";
import { THRESHOLDS } from "../config/thresholds";
import { ensureAccessToken, reportGoogleFailure, type CalendarAccess } from "./oauth";
import { currentGrant, generation, usable } from "./googleAccess";
import { eventBounds, listEvents, MAYA_EVENT_PROPERTY } from "../integrations/google/calendar";
import { formatLocal } from "./time";

const LOOKBACK_MS = 24 * 3600 * 1000;
// The same three weeks her context shows (agent/context CALENDAR_LOOKAHEAD_DAYS); it read two, so week three was always empty.
const HORIZON_MS = 21 * 24 * 3600 * 1000;
const MIN_LEAD_MS = 2 * 24 * 3600 * 1000; // the rail: a calendar idea needs two days of runway

export type EventClass = Doc<"calendarEvents">["class"];

const PRIVATE_RE = /\b(doctor|dr|dentist|therap\w*|clinic|hospital|medical|surgery|lawyer|attorney|court|bank|loan|mortgage|tax(es)?|accountant|hr|performance review|interview|salary|payroll|rehab|pharmacy|prescription|gyn\w*|urolog\w*|psychiat\w*|counsel\w*|divorce|custody|funeral|std|hiv|pregnan\w*|ivf)\b/i;
const ROUTINE_RE = /\b(birthday|holiday|out of office|ooo|pay ?day|rent|gym|workout|laundry|groceries|standup|stand-up|1:1|one on one|sync|check-?in|dentist)\b/i;

/** The code half of classification. `unknown` goes to the model. */
export function classifyByCode(input: { title: string; recurring: boolean }): EventClass {
  if (PRIVATE_RE.test(input.title)) return "private";
  if (input.recurring || ROUTINE_RE.test(input.title)) return "routine";
  return "unknown";
}

export const connectedCreators = internalQuery({
  args: {},
  handler: async (ctx): Promise<Array<{ creatorId: Id<"creators">; grant: string }>> => {
    const requests = [];
    for (const status of ["connected", "attention"] as const) {
      const rows = await ctx.db.query("connections").withIndex("by_provider",
        (q) => q.eq("provider", "google_calendar").eq("status", status)).collect();
      for (const conn of rows) if (usable(conn)) requests.push({ creatorId: conn.creatorId, grant: generation(conn) });
    }
    return requests;
  },
});

export const runAll = internalAction({
  args: {},
  handler: async (ctx): Promise<{ scheduled: number }> => {
    const requests = await ctx.runQuery(internal.calendar.sync.connectedCreators, {});
    for (const request of requests) await ctx.scheduler.runAfter(0, internal.calendar.sync.syncOne, request);
    return { scheduled: requests.length };
  },
});

/** A Google sync carries the same grant through import, classification and signals.
 * A stale response after disconnect or reselection cannot repopulate the previous data. */
export async function ingestRows(ctx: ActionCtx, creatorId: Id<"creators">, rows: Array<{ calendarId: string; externalId: string; title: string; htmlLink?: string; start: number; end: number; allDay: boolean; recurring: boolean; cancelled: boolean }>, timezone: string, now: number, grant: string): Promise<number> {
  const { unknown, moved, dropped } = await ctx.runMutation(internal.calendar.sync.upsertEvents, { creatorId, rows, grant });
  if (moved.length || dropped.length) await ctx.runAction(internal.calendar.sync.followMoves, { creatorId, moved, dropped, grant });
  if (unknown.length > 0) {
    if (!(await ctx.runQuery(internal.calendar.oauth.current, { creatorId, grant }))) return 0;
    const spec = REGISTRY.screener;
    const r = await callModel(ctx, {
      creatorId,
      purpose: "calendar_classify",
      model: spec.primary,
      messages: [
        { role: "system", content: `You sort a content creator's calendar titles. For each, answer one of: "filmable" (an outing, trip, event, launch, milestone, collaboration, anything a short video could ride), "routine" (life admin, meetings, chores, appointments with no story), "private" (health, legal, money, HR, relationships; when in doubt, private). Output ONLY JSON: [{"id": "", "class": ""}]` },
        { role: "user", content: JSON.stringify(unknown.map((u: { id: Id<"calendarEvents">; title: string }) => ({ id: u.id, title: u.title }))) },
      ],
      temperature: 0,
      maxTokens: 600,
      apiKey: process.env.OPENROUTER_API_KEY ?? "",
    });
    const classes: Array<{ id: Id<"calendarEvents">; class: EventClass }> = [];
    if (r.ok) {
      try {
        const m = r.content.match(/\[[\s\S]*\]/);
        for (const x of JSON.parse(m ? m[0] : "[]") as Array<{ id: string; class: string }>) {
          if (!unknown.some((event) => event.id === x.id)) continue;
          if (x.class === "filmable" || x.class === "routine" || x.class === "private") classes.push({ id: x.id as Id<"calendarEvents">, class: x.class });
        }
      } catch {
        /* leave unknown; the next sync tries again */
      }
    }
    if (classes.length) await ctx.runMutation(internal.calendar.sync.applyClasses, { creatorId, classes, grant });
  }
  return await ctx.runMutation(internal.calendar.sync.writeSignals, { creatorId, timezone, now, grant });
}

export const syncOne = internalAction({
  args: { creatorId: v.id("creators"), grant: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ ok: boolean; reason?: string; events?: number; signals?: number }> => {
    const conn = await ctx.runQuery(internal.calendar.oauth.connection, { creatorId: a.creatorId });
    if (!usable(conn) || (a.grant !== undefined && a.grant !== generation(conn))) return { ok: false, reason: "not connected" };
    const grant = generation(conn);
    const creator = await ctx.runQuery(internal.calendar.sync.creatorTz, { creatorId: a.creatorId });
    if (!creator) return { ok: false, reason: "creator not found" };
    let access: CalendarAccess;
    try { access = await ensureAccessToken(ctx, conn); }
    catch { return { ok: false, reason: "token unavailable" }; }
    const { token, used } = access;
    const now = Date.now();
    const timeMin = new Date(now - LOOKBACK_MS).toISOString();
    const timeMax = new Date(now + HORIZON_MS).toISOString();
    const rows: Array<{ calendarId: string; externalId: string; title: string; htmlLink?: string; start: number; end: number; allDay: boolean; recurring: boolean; cancelled: boolean }> = [];
    for (const calendarId of conn.calendarIds ?? ["primary"]) {
      let pageToken: string | undefined;
      try {
        const seen = new Set<string>();
        do {
          if (!(await ctx.runQuery(internal.calendar.oauth.current, { creatorId: a.creatorId, grant }))) return { ok: false, reason: "connection changed" };
          const page = await listEvents(token, { calendarId, timeMin, timeMax, pageToken });
          for (const ev of page.items) {
            if (ev.extendedProperties?.private?.maya === MAYA_EVENT_PROPERTY.maya) continue;
            const b = eventBounds(ev);
            if (!b || !Number.isFinite(b.start) || !Number.isFinite(b.end)) continue;
            rows.push({ calendarId, externalId: ev.id, title: clip(ev.summary ?? "", 120), htmlLink: ev.htmlLink, ...b, recurring: Boolean(ev.recurringEventId), cancelled: ev.status === "cancelled" });
          }
          pageToken = page.nextPageToken;
          if (pageToken && seen.has(pageToken)) throw new Error("repeated page");
          if (pageToken) seen.add(pageToken);
        } while (pageToken);
      } catch (e) {
        await reportGoogleFailure(ctx, used, e);
        return { ok: false, reason: "list failed" };
      }
    }

    const signals = await ingestRows(ctx, a.creatorId, rows, creator.timezone, now, grant);
    const applied = await ctx.runMutation(internal.calendar.oauth.patchConnection, { id: conn._id, grant, expectedToken: used.tokenRef, lastSyncedAt: now, status: "connected" });
    if (!applied) return { ok: false, reason: "connection changed" };
    return { ok: true, events: rows.length, signals };
  },
});

export const creatorTz = internalQuery({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ timezone: string; quietHours: { start: string; end: string } } | null> => {
    const c = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    return c ? { timezone: c.timezone, quietHours: c.quietHours } : null;
  },
});

/** Upsert by (creator, externalId). Private rows keep no title. Returns the rows still `unknown`. */
export const upsertEvents = internalMutation({
  args: {
    creatorId: v.id("creators"), grant: v.optional(v.string()),
    rows: v.array(v.object({ calendarId: v.string(), externalId: v.string(), title: v.string(), htmlLink: v.optional(v.string()), start: v.number(), end: v.number(), allDay: v.boolean(), recurring: v.boolean(), cancelled: v.boolean() })),
  },
  handler: async (ctx, a): Promise<{ unknown: Array<{ id: Id<"calendarEvents">; title: string }>; moved: Array<{ blockId: Id<"calendarBlocks">; from: number; to: number; title: string }>; dropped: Array<{ blockId: Id<"calendarBlocks">; title: string; start: number }> }> => {
    const now = Date.now();
    const unknown: Array<{ id: Id<"calendarEvents">; title: string }> = [];
    // Edge case 1 (plan §17.9, 2026-09-07): an event moved or removed under her. A block she
    // wrote to their calendar follows the event: moved with it, or dropped with it, and she
    // says so once. Reminders re-validate at fire time, so the old ones die on their own.
    const moved: Array<{ blockId: Id<"calendarBlocks">; from: number; to: number; title: string }> = [];
    const dropped: Array<{ blockId: Id<"calendarBlocks">; title: string; start: number }> = [];
    if (a.grant !== undefined && !(await currentGrant(ctx, a.creatorId, a.grant))) return { unknown, moved, dropped };
    for (const r of a.rows) {
      const existing = (await ctx.db.query("calendarEvents").withIndex("by_creator_external", (q) => q.eq("creatorId", a.creatorId).eq("externalId", r.externalId)).filter((q) => q.eq(q.field("calendarId"), r.calendarId)).first()) as Doc<"calendarEvents"> | null;
      const linked = (await ctx.db.query("calendarBlocks").withIndex("by_creator_event", (q) => q.eq("creatorId", a.creatorId).eq("externalEventId", r.externalId)).first()) as Doc<"calendarBlocks"> | null;
      if (linked && linked.status !== "deleted" && (!linked.calendarId || linked.calendarId === r.calendarId)) {
        if (r.cancelled) {
          await ctx.db.patch(linked._id, { status: "deleted", rev: (linked.rev ?? 0) + 1 });
          dropped.push({ blockId: linked._id, title: linked.title, start: linked.start });
        } else if (r.start !== linked.start) {
          const delta = r.start - linked.start;
          await ctx.db.patch(linked._id, { start: r.start, end: linked.end + delta, status: "moved", rev: (linked.rev ?? 0) + 1 }); // they dragged it in their calendar
          moved.push({ blockId: linked._id, from: linked.start, to: r.start, title: linked.title });
        }
      }
      const cls = existing && existing.classifiedBy === "model" && existing.title === r.title ? existing.class : classifyByCode({ title: r.title, recurring: r.recurring });
      const title = cls === "private" ? "" : r.title;
      const status = r.cancelled ? ("cancelled" as const) : ("active" as const);
      if (existing) {
        await ctx.db.patch(existing._id, { title, htmlLink: r.htmlLink, start: r.start, end: r.end, allDay: r.allDay, recurring: r.recurring, class: cls, classifiedBy: cls === existing.class ? existing.classifiedBy : "code", status, updatedAt: now });
        if (cls === "unknown" && status === "active") unknown.push({ id: existing._id, title: r.title });
      } else {
        const id = await ctx.db.insert("calendarEvents", { creatorId: a.creatorId, calendarId: r.calendarId, externalId: r.externalId, title, htmlLink: r.htmlLink, start: r.start, end: r.end, allDay: r.allDay, recurring: r.recurring, class: cls, classifiedBy: "code", status, updatedAt: now, createdAt: now });
        if (cls === "unknown" && status === "active") unknown.push({ id, title: r.title });
      }
    }
    return { unknown, moved, dropped };
  },
});

/** Pure: what she says about one sync's calendar changes, as ONE text (2026-11-03: a move and a delete in the
 * same sync were two texts, and the day's budget held the second, so they never heard about it). */
export function changesLine(moved: Array<{ title: string; to: number }>, dropped: Array<{ title: string }>, when: (t: number) => string): string | null {
  const name = (t: string) => t.replace(/^film: /, "filming ").replace(/^edit: /, "editing ").replace(/^post: /, "posting ");
  if (moved.length === 1 && dropped.length === 0) return `saw you moved ${name(moved[0].title)} to ${when(moved[0].to)} on your calendar. i'll follow; the check-in moves with it.`;
  if (moved.length === 0 && dropped.length === 1) return `you took ${name(dropped[0].title)} off your calendar, so it's off the plan here too. say the word if you want a new slot for it.`;
  const parts = [...moved.map((m) => `moved ${name(m.title)} to ${when(m.to)}`), ...dropped.map((d) => `took ${name(d.title)} off`)];
  if (parts.length === 0) return null;
  const list = parts.length === 2 ? parts.join(" and ") : `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`;
  return `saw you ${list} on your calendar. the plan here follows${moved.length ? ", and the check-ins move with it" : ""}.`;
}

/** After a sync: reminders follow a moved block, and she says what she saw, once per change, in one text. */
export const followMoves = internalAction({
  args: { creatorId: v.id("creators"), grant: v.optional(v.string()), moved: v.array(v.object({ blockId: v.id("calendarBlocks"), from: v.number(), to: v.number(), title: v.string() })), dropped: v.array(v.object({ blockId: v.id("calendarBlocks"), title: v.string(), start: v.number() })) },
  handler: async (ctx, a): Promise<{ said: number }> => {
    if (a.grant !== undefined && !(await ctx.runQuery(internal.calendar.oauth.current, { creatorId: a.creatorId, grant: a.grant }))) return { said: 0 };
    const tz = (await ctx.runQuery(internal.calendar.sync.creatorTz, { creatorId: a.creatorId }))?.timezone ?? "UTC";
    const when = (t: number) => new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long", hour: "numeric", minute: "2-digit" }).format(t).toLowerCase().replace(":00", "");
    for (const m of a.moved) await ctx.runAction(internal.calendar.reminders.scheduleFor, { blockId: m.blockId });
    const body = changesLine(a.moved, a.dropped, when);
    if (!body) return { said: 0 };
    const key = [...a.moved.map((m) => `m${m.blockId}:${m.to}`), ...a.dropped.map((d) => `d${d.blockId}`)].sort().join(",");
    const { sent } = await ctx.runMutation(internal.calendar.sync.notifyChanges, { creatorId: a.creatorId, grant: a.grant, body, dedupeKey: a.moved.length + a.dropped.length === 1 ? (a.moved[0] ? `evmove:${a.moved[0].blockId}:${a.moved[0].to}` : `evdrop:${a.dropped[0].blockId}`) : `evchg:${key}` });
    return { said: sent ? 1 : 0 };
  },
});

export const notifyChanges = internalMutation({
  args: { creatorId: v.id("creators"), grant: v.optional(v.string()), body: v.string(), dedupeKey: v.string() },
  handler: async (ctx, a): Promise<{ sent: boolean }> => {
    if (a.grant !== undefined && !(await currentGrant(ctx, a.creatorId, a.grant))) return { sent: false };
    const { sent } = await ctx.runMutation(internal.core.messages.send, {
      creatorId: a.creatorId, surface: "telegram", body: a.body, dedupeKey: a.dedupeKey, proactive: true, kind: "calendar",
    });
    return { sent };
  },
});

export const applyClasses = internalMutation({
  args: { creatorId: v.id("creators"), grant: v.optional(v.string()), classes: v.array(v.object({ id: v.id("calendarEvents"), class: v.union(v.literal("filmable"), v.literal("private"), v.literal("routine"), v.literal("unknown")) })) },
  handler: async (ctx, a): Promise<null> => {
    if (a.grant !== undefined && !(await currentGrant(ctx, a.creatorId, a.grant))) return null;
    for (const x of a.classes) {
      const row = (await ctx.db.get(x.id)) as Doc<"calendarEvents"> | null;
      if (!row || row.creatorId !== a.creatorId) continue; // never cross a tenant on a model's say-so
      await ctx.db.patch(x.id, { class: x.class, classifiedBy: "model", title: x.class === "private" ? "" : row.title, updatedAt: Date.now() });
    }
    return null;
  },
});

/** Pure: an event by what it is, not which calendar it came from. */
export function eventKey(e: Pick<Doc<"calendarEvents">, "title" | "start">): string {
  return `${(e.title ?? "").trim().toLowerCase().replace(/\s+/g, " ")}|${e.start}`;
}

/** One `calendar` signal per filmable event with two days of runway; never twice for the same event. */
export const writeSignals = internalMutation({
  args: { creatorId: v.id("creators"), timezone: v.string(), now: v.number(), grant: v.optional(v.string()) },
  handler: async (ctx, a): Promise<number> => {
    if (a.grant !== undefined && !(await currentGrant(ctx, a.creatorId, a.grant))) return 0;
    const events = (await ctx.db.query("calendarEvents").withIndex("by_creator_start", (q) => q.eq("creatorId", a.creatorId).gte("start", a.now + MIN_LEAD_MS).lte("start", a.now + HORIZON_MS)).collect()) as Doc<"calendarEvents">[];
    const filmable = events.filter((e) => e.class === "filmable" && e.status === "active" && e.title);
    if (filmable.length === 0) return 0;
    const existing = (await ctx.db.query("signals").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).order("desc").take(300)) as Doc<"signals">[];
    const seen = new Set(existing.filter((s) => s.kind === "calendar" && s.calendarEventId).map((s) => s.calendarEventId as string));
    // The same event on Google and on the phone (a Google account added to the iPhone) is one idea, not two.
    const byId = new Map(events.map((e) => [e.externalId, e]));
    const sameThing = new Set(existing.filter((s) => s.kind === "calendar" && s.calendarEventId).map((s) => byId.get(s.calendarEventId as string)).filter((e): e is Doc<"calendarEvents"> => Boolean(e)).map(eventKey));
    let n = 0;
    for (const e of filmable) {
      if (seen.has(e.externalId) || sameThing.has(eventKey(e))) continue;
      sameThing.add(eventKey(e));
      const daysOut = Math.round((e.start - a.now) / 86_400_000);
      await ctx.db.insert("signals", {
        creatorId: a.creatorId,
        kind: "calendar",
        sourcePostIds: [`cal:${e.externalId}`],
        calendarEventId: e.externalId,
        score: Math.max(1, 14 - daysOut) / 14 + 1, // sooner sorts higher, and above the 1× breakout floor
        corroboration: { accounts: 0, soundRising: false },
        verdict: "pending",
        url: e.htmlLink ?? undefined,
        detected: `their calendar: "${e.title}" ${e.allDay ? "on" : "at"} ${formatLocal(e.start, a.timezone, { withTime: !e.allDay })} (${daysOut} days out); ${e.htmlLink ?? ""}`.trim(),
        why: `their calendar: "${e.title}" ${e.allDay ? "on" : "at"} ${formatLocal(e.start, a.timezone, { withTime: !e.allDay })} (${daysOut} days out); ${e.htmlLink ?? ""}`.trim(),
        thresholdsVersion: THRESHOLDS.version,
        createdAt: a.now,
      });
      n++;
    }
    return n;
  },
});

/** Plan tab and the scout's context: what is on their calendar in the next two weeks, minus private. */
export const upcoming = internalQuery({
  args: { creatorId: v.id("creators"), now: v.number() },
  handler: async (ctx, a): Promise<Array<{ externalId: string; title: string; start: number; end: number; allDay: boolean; class: EventClass; htmlLink: string | null }>> => {
    const rows = (await ctx.db.query("calendarEvents").withIndex("by_creator_start", (q) => q.eq("creatorId", a.creatorId).gte("start", a.now).lte("start", a.now + HORIZON_MS)).collect()) as Doc<"calendarEvents">[];
    return rows.filter((r) => r.status === "active" && r.class !== "private").map((r) => ({ externalId: r.externalId, title: r.title, start: r.start, end: r.end, allDay: r.allDay, class: r.class, htmlLink: r.htmlLink ?? null }));
  },
});
