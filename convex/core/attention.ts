/** Shared by app preferences, the writer, the editor, queue admission and dispatch. */
import { v } from "convex/values";
import { internalMutation } from "../lib/functions";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { dayKeyInZone } from "./cadence";
import { inQuietHours } from "../scout/gate";
import { currentProjects } from "./projects";
import { mootReasonFor } from "../calendar/liveness";
import { hushed } from "./burst";

export type AttentionPace = NonNullable<Doc<"creators">["attentionPace"]>;
export type Contact = Pick<Doc<"messages">, "kind" | "request">;
type Creator = Doc<"creators">;
type Reader = Pick<QueryCtx, "db">;
const H = 3_600_000;
const WEEK = 7 * 24 * H;
const SWITCH = "beta:outreach";
const LEGACY = { less: "best", normal: "few", more: "daily" } as const;
export const PACE_COPY = {
  asked: "Only when you ask",
  best: "Up to one a week",
  few: "Up to three a week, at least two days apart",
  daily: "Up to one a day",
};

export function paceOf(c: Pick<Creator, "attentionPace" | "textFirstPace" | "beta">) {
  return c.attentionPace ?? (c.beta ? LEGACY[c.textFirstPace ?? "normal"] : null);
}

export async function choosePace(ctx: MutationCtx, c: Creator, pace: AttentionPace) {
  await ctx.db.patch(c._id, { attentionPace: pace, updatedAt: Date.now() });
  return { ok: true, body: PACE_COPY[pace] + ". Requested reminders and routines are separate. A pause stays in effect." };
}

export function validHours(quiet: Creator["quietHours"], timezone: string) {
  if (![quiet.start, quiet.end].every(s => /^([01]\d|2[0-3]):[0-5]\d$/.test(s)) || quiet.start === quiet.end) return false;
  try { return Boolean(timezone && new Intl.DateTimeFormat("en-US", { timeZone: timezone })); }
  catch { return false; }
}

export const setPilotOutreach = internalMutation({
  args: { enabled: v.boolean() },
  handler: async (ctx, a) => {
    const row = await ctx.db.query("syncState").withIndex("by_key", q => q.eq("key", SWITCH)).unique();
    const data = { value: a.enabled ? "on" : "off", updatedAt: Date.now() };
    if (row) await ctx.db.patch(row._id, data);
    else await ctx.db.insert("syncState", { key: SWITCH, ...data });
    return { enabled: a.enabled };
  },
});

export function isSetup(kind?: string) {
  return kind === "hello" || kind === "first_read";
}

// The two most recent independent starts and last genuine message are sufficient to detect silence.
export function paceHold(a: { pace: AttentionPace; timezone: string; now: number; starts: number[]; lastIn: number | null }): string | null {
  const { pace, now, timezone, lastIn } = a;
  if (pace === "asked") return "only when they ask";
  const starts = [...a.starts].sort((x, y) => y - x);
  if (!starts.length) return null;
  const unanswered = starts.filter(t => lastIn === null || t >= lastIn).length;
  if (unanswered >= 2) return "two unanswered starts, waiting for their next message";
  if (unanswered === 1 && now - starts[0] < 72 * H) return "unanswered, give them at least three days";
  const week = starts.filter(t => now - t < WEEK);
  if (pace === "best" && week.length) return "one in seven days";
  if (pace === "few" && week.length >= 3) return "three in seven days";
  if (pace === "few" && now - starts[0] < 48 * H) return "space starts by two days";
  if (pace === "daily" && (now - starts[0] < 20 * H || dayKeyInZone(starts[0], timezone) === dayKeyInZone(now, timezone))) return "one per local day, at least 20 hours apart";
  return null;
}

export async function lastParticipation(ctx: Reader, creatorId: Id<"creators">, now: number) {
  const latest = await Promise.all(["inbound", "file"].map(kind => ctx.db.query("messages")
    .withIndex("by_creator_direction_kind", q => q.eq("creatorId", creatorId).eq("direction", "in").eq("kind", kind).lte("ts", now))
    .order("desc").first()));
  return latest.reduce<number | null>((t, m) =>
    m && !m.withdrawnAt && m.surface !== "system" && (m.kind === "file" || m.body.trim()) && (t === null || m.ts > t) ? m.ts : t, null);
}

/** Reservations prevent simultaneous sends. A cancelled reservation releases its slot. */
export async function liveStarts(ctx: Reader, c: Creator, exclude?: Id<"messages">) {
  const entries = (c.attentionStarts ?? []).filter(e => e.id !== exclude);
  const messages = await Promise.all(entries.map(e => ctx.db.get(e.id)));
  return entries.filter((_, i) => !messages[i]?.withdrawnAt);
}

async function requestHold(ctx: Reader, c: Creator, a: Contact, now: number) {
  const request = a.request;
  if (!request) return "no request on file";
  if ("routineId" in request) {
    const r = c.routines?.find(r => r.id === request.routineId);
    return a.kind === "routine" && r && r.lastRunDay === dayKeyInZone(now, c.timezone) ? null : "routine stopped or no longer due";
  }
  if ("blockId" in request) {
    const b = await ctx.db.get(request.blockId);
    return a.kind === "reminder" && b && b.creatorId === c._id && b.consentAt && b.status !== "deleted" &&
      b.start === request.start && now <= b.end && !(await mootReasonFor(ctx, b)) ? null : "booking changed or no longer needed";
  }
  const m = await ctx.db.get(request.messageId);
  return a.kind === "plan" && m && m.direction === "in" && m.creatorId === c._id && m.kind === "inbound" &&
    !m.withdrawnAt && now - m.ts < 24 * H ? null : "no current request for a plan";
}

// Only these concrete findings can interrupt a pilot creator. Check-ins and generic returns stay silent.
const FINDINGS = new Set(["scout", "for_you", "trend", "comment", "deal", "partnership", "post_read", "review", "plan", "saw_it"]);
const DISCOVERY = new Set(["scout", "for_you", "trend", "plan"]);
export async function attentionHold(ctx: Reader, c: Creator, a: Contact, now: number, dispatching?: Doc<"messages">): Promise<string | null> {
  const pace = paceOf(c);
  if (!pace) return null;
  if (!["trialing", "active", "comped"].includes(c.plan.status)) return "inactive account";
  if (isSetup(a.kind)) {
    if (a.kind === "hello" && c.channel.pairedAt && now - c.channel.pairedAt > 24 * H) return "stale greeting";
    return null;
  }
  if (!c.channel.paired || c.channel.broken) return "not paired";
  if (!validHours(c.quietHours, c.timezone)) return "check quiet hours";
  if (inQuietHours(now, c.timezone, c.quietHours)) return "quiet hours";
  const lastIn = await lastParticipation(ctx, c._id, now);
  if (c.hushedAt && hushed(c, lastIn, now)) return "they said hold on";
  if (a.request || a.kind === "reminder" || a.kind === "routine") return await requestHold(ctx, c, a, now);
  if (c.beta && (await ctx.db.query("syncState").withIndex("by_key", q => q.eq("key", SWITCH)).unique())?.value === "off")
    return "pilot outreach disabled";
  if (!a.kind || !FINDINGS.has(a.kind)) return "keep this in the app";
  if (dispatching && (now - dispatching.ts > H || (lastIn !== null && lastIn > dispatching.ts))) return "stale outreach";
  const hold = paceHold({ pace, now, timezone: c.timezone, lastIn, starts: (await liveStarts(ctx, c, dispatching?._id)).map(e => e.ts) });
  if (hold) return hold;
  if (c.channel.pairedAt && now - c.channel.pairedAt < 24 * H) return "let them get started";
  if (lastIn && now - lastIn < H / 2) return "in a conversation";
  if (DISCOVERY.has(a.kind) && (await currentProjects(ctx, c._id)).length) return "help finish their current video";
  if (a.kind === "plan" && c.weekPlansOffAt) return "weekly plans disabled";
  return null;
}
