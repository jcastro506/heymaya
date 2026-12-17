/**
 * The iPhone's own calendar (2026-10-01). The app asks once, at the moment there's something to put on
 * it, and then writes their booked sessions into whatever calendar the phone uses (iCloud, Google,
 * Outlook), with no Google sign-in and no OAuth review. It also reports when they're busy, start and
 * end only, never what the event is, so she plans around their real week. The server says what should
 * be on the calendar; the app makes it so whenever it runs and reports back the event ids.
 */
import { v } from "convex/values";
import { internalAction, query, type QueryCtx, type MutationCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { internalMutation, mutation } from "../lib/functions";
import type { Doc, Id } from "../_generated/dataModel";
import { creatorForIdentity } from "../core/identity";
import { liveBlocks, retireMootFor } from "./liveness";
import { eventDescription, eventSummary, ideaForEvent } from "./eventBody";

export const DEVICE = { aheadDays: 21, maxBusy: 150, maxSpanMs: 14 * 3_600_000 } as const;

async function windowBlocks(ctx: QueryCtx, creatorId: Id<"creators">, now: number): Promise<Doc<"calendarBlocks">[]> {
  return (await ctx.db.query("calendarBlocks").withIndex("by_creator", (q) => q.eq("creatorId", creatorId).gte("start", now - 86_400_000).lte("start", now + DEVICE.aheadDays * 86_400_000)).take(200)) as Doc<"calendarBlocks">[];
}

/**
 * Pure: Google holds their sessions once it's connected (2026-11-02), so the iPhone's calendar doesn't get a
 * second copy of each. Until they disconnect: a connection that needs a reconnect still has the events on it.
 */
export function googleOwnsWrites(conn: Pick<Doc<"connections">, "status"> | null): boolean {
  return Boolean(conn && conn.status !== "disconnected");
}

type DevicePlan = { status: "granted" | "denied" | null; google: boolean; write: Array<{ id: string; title: string; notes: string; start: number; end: number; eventId: string | null }>; remove: Array<{ id: string; eventId: string }> };

/** What their phone's calendar should hold: every booked session ahead, and the ones to take off. One definition: the app's sync and the day sim both read it. */
export async function devicePlanFor(ctx: QueryCtx, c: Doc<"creators">): Promise<DevicePlan> {
  if (c.plan.status === "deleting" || c.deviceCalendar?.status !== "granted") {
    return { status: c.deviceCalendar?.status ?? null, google: false, write: [], remove: [] };
  }
  const now = Date.now();
  const all = await windowBlocks(ctx, c._id, now);
  const conn = (await ctx.db.query("connections").withIndex("by_creator", (q) => q.eq("creatorId", c._id).eq("provider", "google_calendar")).first()) as Doc<"connections"> | null;
  const google = googleOwnsWrites(conn);
  const live = new Set((await liveBlocks(ctx, c._id, all)).map((b) => String(b._id)));
  const write: DevicePlan["write"] = [];
  const remove: DevicePlan["remove"] = [];
  for (const b of all) {
    const keep = !google && live.has(String(b._id)) && b.status !== "deleted" && Boolean(b.consentAt) && b.end > now;
    if (keep) {
      const idea = b.ideaId ? ((await ctx.db.get(b.ideaId)) as Doc<"ideas"> | null) : null;
      write.push({ id: String(b._id), title: eventSummary(b.kind, b.title), notes: eventDescription({ kind: b.kind, idea: ideaForEvent(idea), title: b.title }), start: b.start, end: b.end, eventId: b.deviceEventId ?? null });
    } else if (b.deviceEventId && (b.end > now || b.status === "deleted")) remove.push({ id: String(b._id), eventId: b.deviceEventId });
  }
  return { status: c.deviceCalendar?.status ?? null, google, write, remove };
}

type Granted = Doc<"creators"> & { deviceCalendar: NonNullable<Doc<"creators">["deviceCalendar"]> };
function permitted(c: Doc<"creators"> | null, grant?: string): c is Granted {
  return !!c && c.plan.status !== "deleting" && c.deviceCalendar?.status === "granted" && c.deviceCalendar.grant === grant;
}

export const plan = query({
  args: { grant: v.optional(v.string()) },
  handler: async (ctx, a): Promise<DevicePlan | null> => {
    const c = await creatorForIdentity(ctx);
    if (!c || c.plan.status === "deleting") return null;
    if (c.deviceCalendar?.grant !== a.grant) return { status: "denied", google: false, write: [], remove: [] };
    return await devicePlanFor(ctx, c);
  },
});

// Older builds sent titles. Remove those imported events and pending signals,
// including those outside today's window. Google has a separate connection.
async function clearImports(ctx: MutationCtx, creatorId: Id<"creators">) {
  const events = await ctx.db.query("calendarEvents").withIndex("by_creator_external",
    q => q.eq("creatorId", creatorId).gte("externalId", "device:").lt("externalId", "device;")).take(125);
  const signals = await ctx.db.query("signals").withIndex("by_creator_calendar",
    q => q.eq("creatorId", creatorId).gte("calendarEventId", "device:").lt("calendarEventId", "device;")).take(125);
  for (const row of [...events, ...signals]) await ctx.db.delete(row._id);
  if (events.length === 125 || signals.length === 125) {
    await ctx.scheduler.runAfter(0, internal.calendar.device.clearLegacy, { creatorId });
  }
}

export const clearLegacy = internalMutation({
  args: { creatorId: v.id("creators") },
  handler: (ctx, a): Promise<void> => clearImports(ctx, a.creatorId),
});

/** An explicit new connection replaces the previous device's grant. A delayed
 * sync, calendar picker or revoke from the old grant cannot overwrite it. */
export const setStatus = mutation({
  args: {
    status: v.union(v.literal("granted"), v.literal("denied")),
    grant: v.optional(v.string()), account: v.optional(v.string()),
  },
  handler: async (ctx, a): Promise<{ ok: boolean }> => {
    const c = await creatorForIdentity(ctx);
    if (!c || c.plan.status === "deleting" || (a.account !== undefined && c.clerkUserId !== a.account)) return { ok: false };
    if (a.grant !== undefined && (!a.account || !/^[a-zA-Z0-9-]{24,64}$/.test(a.grant))) return { ok: false };
    if (c.deviceCalendar?.grant !== a.grant && (a.status === "denied" || !a.grant)) return { ok: false };
    const now = Date.now();
    await ctx.db.patch(c._id, { deviceCalendar: { status: a.status, grant: a.grant, at: now, busy: [], busyAt: now }, updatedAt: now });
    await clearImports(ctx, c._id);
    return { ok: true };
  },
});

/** What the app wrote and removed. Only their own blocks; an unknown id is ignored. */
/**
 * They changed one of her sessions in their phone's Calendar app (2026-11-03): moved it, or deleted it. The
 * app used to put it back on its next sync, so a drag in Apple Calendar never stuck. Now the app reports the
 * change and the plan follows, the way it does for Google (sync.followMoves: reminders move, she says so once).
 *
 * `seen` is the start the app last wrote: a move counts only while the server still has that start, so a
 * session she moved by text a moment ago isn't dragged back by the phone's stale copy. Only their own booked
 * sessions that are on the phone; anything else is ignored.
 */
export const changed = mutation({
  args: {
    grant: v.optional(v.string()),
    moved: v.array(v.object({ id: v.string(), s: v.number(), e: v.number(), seen: v.number() })),
    gone: v.array(v.string()),
  },
  handler: async (ctx, a): Promise<{ ok: boolean; moved: number; gone: number }> => {
    const c = await creatorForIdentity(ctx);
    if (!permitted(c, a.grant)) return { ok: false, moved: 0, gone: 0 };
    const now = Date.now();
    const mine = async (raw: string): Promise<Doc<"calendarBlocks"> | null> => {
      const id = ctx.db.normalizeId("calendarBlocks", raw);
      const b = id ? ((await ctx.db.get(id)) as Doc<"calendarBlocks"> | null) : null;
      return b && b.creatorId === c._id && b.consentAt && b.deviceEventId && b.status !== "deleted" ? b : null;
    };
    const moved: Array<{ blockId: Id<"calendarBlocks">; from: number; to: number; title: string }> = [];
    const dropped: Array<{ blockId: Id<"calendarBlocks">; title: string; start: number }> = [];
    for (const m of a.moved.slice(0, 50)) {
      const b = await mine(m.id);
      const sane = Number.isFinite(m.s) && Number.isFinite(m.e) && m.e > m.s && m.e - m.s <= DEVICE.maxSpanMs && m.s > now - 86_400_000 && m.s < now + DEVICE.aheadDays * 86_400_000;
      if (!b || !sane || b.start !== m.seen || (m.s === b.start && m.e === b.end)) continue;
      await ctx.db.patch(b._id, { start: m.s, end: m.e, status: "moved", rev: (b.rev ?? 0) + 1 });
      moved.push({ blockId: b._id, from: b.start, to: m.s, title: b.title });
    }
    for (const g of a.gone.slice(0, 50)) {
      const b = await mine(g);
      if (!b || b.end <= now) continue;
      await ctx.db.patch(b._id, { status: "deleted", deviceEventId: undefined, rev: (b.rev ?? 0) + 1 });
      // A dropped film takes its edit and post with it when nothing else films that idea (liveness.ts).
      if (b.kind === "film" && b.ideaId) await retireMootFor(ctx, c._id, b.ideaId);
      dropped.push({ blockId: b._id, title: b.title, start: b.start });
    }
    if (moved.length || dropped.length) await ctx.scheduler.runAfter(0, internal.calendar.sync.followMoves, { creatorId: c._id, moved, dropped });
    return { ok: true, moved: moved.length, gone: dropped.length };
  },
});

export const synced = mutation({
  args: { grant: v.optional(v.string()), written: v.array(v.object({ id: v.string(), eventId: v.string() })), removed: v.array(v.string()) },
  handler: async (ctx, a): Promise<{ ok: boolean; updated: number }> => {
    const c = await creatorForIdentity(ctx);
    if (!permitted(c, a.grant)) return { ok: false, updated: 0 };
    let updated = 0;
    for (const w of a.written.slice(0, 200)) {
      const id = ctx.db.normalizeId("calendarBlocks", w.id);
      const b = id ? ((await ctx.db.get(id)) as Doc<"calendarBlocks"> | null) : null;
      if (b && b.creatorId === c._id && b.consentAt && b.status !== "deleted" && w.eventId.length > 0 && w.eventId.length <= 300) { await ctx.db.patch(b._id, { deviceEventId: w.eventId }); updated++; }
    }
    for (const r of a.removed.slice(0, 200)) {
      const id = ctx.db.normalizeId("calendarBlocks", r);
      const b = id ? ((await ctx.db.get(id)) as Doc<"calendarBlocks"> | null) : null;
      if (b && b.creatorId === c._id) { await ctx.db.patch(b._id, { deviceEventId: undefined }); updated++; }
    }
    return { ok: true, updated };
  },
});

/** Pure: busy times as the app reported them, kept sane. Never titles; sorted; bounded. */
export function cleanBusy(windows: Array<{ s: number; e: number }>, now: number): Array<{ s: number; e: number }> {
  return windows
    .filter((w) => Number.isFinite(w.s) && Number.isFinite(w.e) && w.e > w.s && w.e - w.s <= DEVICE.maxSpanMs && w.e > now - 86_400_000 && w.s < now + DEVICE.aheadDays * 86_400_000)
    .sort((x, y) => x.s - y.s)
    .slice(0, DEVICE.maxBusy);
}

async function saveBusy(ctx: MutationCtx, c: Granted, windows: Array<{ s: number; e: number }>) {
  const now = Date.now();
  const kept = cleanBusy(windows.slice(0, 1000), now).map(({ s, e }) => ({ s, e }));
  await ctx.db.patch(c._id, { deviceCalendar: { ...c.deviceCalendar, busy: kept, busyAt: now } });
  return { ok: true, kept: kept.length };
}

export const busy = mutation({
  args: { grant: v.optional(v.string()), windows: v.array(v.object({ s: v.number(), e: v.number() })) },
  handler: async (ctx, a): Promise<{ ok: boolean; kept: number }> => {
    const c = await creatorForIdentity(ctx);
    if (!permitted(c, a.grant)) return { ok: false, kept: 0 };
    return await saveBusy(ctx, c, a.windows);
  },
});

/** Stale availability is not a promise that a creator is free. */
export function deviceBusyOf(c: Pick<Doc<"creators">, "deviceCalendar">, now = Date.now()): Array<{ start: number; end: number }> {
  if (c.deviceCalendar?.status !== "granted" || now - (c.deviceCalendar.busyAt ?? 0) > 3 * 86_400_000) return [];
  return (c.deviceCalendar.busy ?? []).map(w => ({ start: w.s, end: w.e }));
}

/** Compatibility for pre-beta clients. Discard every title, identifier and
 * recurrence flag before storage. Never enqueue or classify a device event. */
export const events = mutation({
  args: { events: v.array(v.object({ id: v.string(), title: v.string(), s: v.number(), e: v.number(), allDay: v.boolean(), recurring: v.boolean() })) },
  handler: async (ctx, a): Promise<{ ok: boolean; kept: number }> => {
    const c = await creatorForIdentity(ctx);
    if (!permitted(c)) return { ok: false, kept: 0 };
    await clearImports(ctx, c._id);
    return await saveBusy(ctx, c, a.events.slice(0, 400).filter(e => !e.allDay).map(({ s, e }) => ({ s, e })));
  },
});

// Let outstanding jobs from older releases drain without sending any title
// to a model or writing data back after a disconnect.
export const ingest = internalAction({
  args: { creatorId: v.id("creators"), rows: v.array(v.object({ calendarId: v.string(), externalId: v.string(), title: v.string(), start: v.number(), end: v.number(), allDay: v.boolean(), recurring: v.boolean(), cancelled: v.boolean() })) },
  handler: async (): Promise<{ signals: number }> => ({ signals: 0 }),
});
