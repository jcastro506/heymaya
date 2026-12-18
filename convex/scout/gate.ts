import { regionFor, topicsOf } from "../lib/discovery";
import { scheduleFor } from "./discovery";
/**
 * The gate (plan §13.8, D6): the only function that decides whether anything
 * proactive reaches a creator. Rails first, each with a named reason; then the
 * ranked candidates go to the scout skill for the two judgment calls (notable,
 * fits). Every outcome writes `signals.verdict` and `signals.why`.
 */

import { pausedByThem } from "../core/paused";
import { v } from "convex/values";
import { countsTowardCap } from "../core/messages";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import type { Doc, Id } from "../_generated/dataModel";
import { rankMultiplier, tasteHint, TASTE, type Affinity } from "../taste/affinities";
import { separatedCreator } from "../taste/separation";
import { budgetExhausted } from "../core/budgets";
import { THRESHOLDS } from "../config/thresholds";
import { dayKeyInZone } from "../core/cadence";

export interface Rails {
  ok: boolean;
  reason?: string;
  localHour: number;
  sentToday: number;
}

/** Local hour and "HH:MM" quiet-hours arithmetic in the creator's timezone. */
export function localHourMinute(now: number, timezone: string): { hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(now));
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  return { hour, minute };
}

export function inQuietHours(now: number, timezone: string, quiet: { start: string; end: string }): boolean {
  const { hour, minute } = localHourMinute(now, timezone);
  const cur = hour * 60 + minute;
  const [sh, sm] = quiet.start.split(":").map(Number);
  const [eh, em] = quiet.end.split(":").map(Number);
  const s = sh * 60 + sm, e = eh * 60 + em;
  return s <= e ? cur >= s && cur < e : cur >= s || cur < e; // overnight window wraps
}

/** After the first read, no idea for this long, by any path. */
export const READ_SETTLE_MS = 30 * 60_000;

/** The rails, read from rows. Pure given its inputs. */
export function checkRails(input: { creator: Doc<"creators">; sentToday: number; openQuestion: boolean; now: number; budget?: Pick<Doc<"budgets">, "spentUsd" | "watches" | "marginalCredits"> | null; firstReadAt?: number | null }): Rails {
  const { creator, now } = input;
  const { hour } = localHourMinute(now, creator.timezone);
  if (pausedByThem(creator)) return { ok: false, reason: "they asked her to stop texting first", localHour: hour, sentToday: input.sentToday };
  if (creator.plan.status === "canceled" || creator.plan.status === "deleting") return { ok: false, reason: `plan is ${creator.plan.status}`, localHour: hour, sentToday: input.sentToday };
  // §19.3: past due keeps proactive for three days of grace, then it pauses; nothing is deleted.
  if (creator.plan.status === "past_due" && creator.plan.pastDueSince && now - creator.plan.pastDueSince > 3 * 86_400_000) return { ok: false, reason: "plan is past due for more than three days", localHour: hour, sentToday: input.sentToday };
  if (!creator.channel.paired) return { ok: false, reason: "not paired", localHour: hour, sentToday: input.sentToday };
  // B4: someone who just told her they're not okay doesn't get "3 hooks for thursday".
  if (creator.careUntil && now < creator.careUntil) return { ok: false, reason: "care pause after a distress message", localHour: hour, sentToday: input.sentToday };
  // Live 2026-09-07: the hourly scout landed on top of the first read. The read gets half an
  // hour to be read before any idea, whichever path the scout arrives by.
  if (input.firstReadAt && now - input.firstReadAt < READ_SETTLE_MS) return { ok: false, reason: "the first read just landed; let it settle", localHour: hour, sentToday: input.sentToday };
  if (inQuietHours(now, creator.timezone, creator.quietHours ?? THRESHOLDS.quietHoursDefault)) return { ok: false, reason: "quiet hours", localHour: hour, sentToday: input.sentToday };
  if (input.sentToday >= THRESHOLDS.dailyMessageCap) return { ok: false, reason: `daily cap (${THRESHOLDS.dailyMessageCap}) reached`, localHour: hour, sentToday: input.sentToday };
  if (input.openQuestion) return { ok: false, reason: "a question is still open", localHour: hour, sentToday: input.sentToday };
  const spent = budgetExhausted(input.budget ?? null);
  if (spent) return { ok: false, reason: `budget exhausted: ${spent}`, localHour: hour, sentToday: input.sentToday };
  return { ok: true, localHour: hour, sentToday: input.sentToday };
}

/** §24: the rails alone, for the cadence touches. Same rules as the scout, none of its candidates. */
export const railsOnly = internalQuery({
  args: { creatorId: v.id("creators"), now: v.number() },
  handler: async (ctx, a): Promise<{ ok: boolean; reason?: string } | null> => {
    const creator = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    if (!creator) return null;
    const day = dayKeyInZone(a.now, creator.timezone);
    const recent = (await ctx.db.query("messages").withIndex("by_creator_and_ts", (q) => q.eq("creatorId", a.creatorId)).order("desc").take(50)) as Doc<"messages">[];
    const sentToday = recent.filter((m) => countsTowardCap(m) && dayKeyInZone(m.ts, creator.timezone) === day).length;
    const openQuestion = recent.some((m) => m.direction === "out" && m.awaitingAnswer);
    const budget = (await ctx.db.query("budgets").withIndex("by_creator_day", (q) => q.eq("creatorId", a.creatorId).eq("day", day)).first()) as Doc<"budgets"> | null;
    const firstReadAt = recent.find((m) => m.direction === "out" && m.kind === "first_read")?.ts ?? null;
    const rails = checkRails({ creator, sentToday, openQuestion, now: a.now, budget, firstReadAt });
    return { ok: rails.ok, reason: rails.ok ? undefined : rails.reason };
  },
});

export const railsFor = internalQuery({
  args: { creatorId: v.id("creators"), now: v.number() },
  handler: async (ctx, a): Promise<{ rails: Rails; creator: Doc<"creators">; candidates: Doc<"signals">[]; tasteHints: Record<string, string>; tasteDropped: Array<{ signalId: Id<"signals">; why: string }>; exploreOpen: boolean; askStop: Array<{ trackedAccountId: Id<"trackedAccounts">; handle: string }> } | null> => {
    let creator = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    if (!creator) return null;
    creator = await separatedCreator(ctx, creator);
    const day = dayKeyInZone(a.now, creator.timezone);
    const recent = (await ctx.db.query("messages").withIndex("by_creator_and_ts", (q) => q.eq("creatorId", a.creatorId)).order("desc").take(50)) as Doc<"messages">[];
    const sentToday = recent.filter((m) => countsTowardCap(m) && dayKeyInZone(m.ts, creator.timezone) === day).length;
    // An open question blocks, full stop. It stops being open when they answer (either
    // inbound door closes it) or when their day ends (the nightly sweep). A fixed TTL here
    // was a second, contradictory rule for the same thing.
    const openQuestion = recent.some((m) => m.direction === "out" && m.awaitingAnswer);
    const budget = (await ctx.db.query("budgets").withIndex("by_creator_day", (q) => q.eq("creatorId", a.creatorId).eq("day", day)).first()) as Doc<"budgets"> | null;
    const firstReadAt = recent.find((m) => m.direction === "out" && m.kind === "first_read")?.ts ?? null;
    const rails = checkRails({ creator, sentToday, openQuestion, now: a.now, budget, firstReadAt });
    const pending = (await ctx.db.query("signals").withIndex("by_creator_verdict", (q) => q.eq("creatorId", a.creatorId).eq("verdict", "pending")).order("desc").take(150)) as Doc<"signals">[];
    const fresh: Doc<"signals">[] = [];
    for (const s of pending) {
      if (s.kind === "calendar") {
        // The calendar rail (§13.8): the event must still be filmable, active, and ≥ 2 days ahead.
        const ev = s.calendarEventId ? ((await ctx.db.query("calendarEvents").withIndex("by_creator_external", (q) => q.eq("creatorId", a.creatorId).eq("externalId", s.calendarEventId!)).first()) as Doc<"calendarEvents"> | null) : null;
        if (ev && ev.status === "active" && ev.class === "filmable" && ev.start - a.now >= 2 * 86_400_000) fresh.push(s);
        continue;
      }
      if (a.now - s.createdAt < THRESHOLDS.breakoutMaxAgeHours * 3_600_000) fresh.push(s);
    }
    // Taste (§13.10 (5)): coarse features are known now (source kind, account); re-rank by
    // affinity and drop a hard no with the reason written, so she can say why when asked.
    const now = a.now;
    const affinities = (creator.affinities ?? []) as Affinity[];
    const tasteHints: Record<string, string> = {};
    const tasteDropped: Array<{ signalId: Id<"signals">; why: string }> = [];
    const askStop: Array<{ trackedAccountId: Id<"trackedAccounts">; handle: string }> = [];
    const ranked: Array<{ s: Doc<"signals">; rank: number }> = [];
    let worthSeeingPassed = 0;
    const row=await scheduleFor(ctx,a.creatorId);
    const topics=row?topicsOf(row):[];
    for (const s of fresh) {
      if((s.searchRegion && s.searchRegion!==regionFor(creator.timezone,creator.discoveryRegion)) ||
         (s.searchTopic && !topics.includes(s.searchTopic))){
        tasteDropped.push({signalId:s._id,why:"search preference changed"});
        continue;
      }
      // §13.12 rail: a transfer candidate needs the screener's mark, and at most one a day reaches the scout.
      if (s.kind === "sound" && !(s.corroboration.soundRising && s.corroboration.accounts >= 2)) {
        tasteDropped.push({ signalId: s._id, why: "rail: sound not rising across the lane" });
        continue;
      }
      if (s.kind === "worth_seeing") {
        if (!s.formatFingerprint) {
          tasteDropped.push({ signalId: s._id, why: "rail: no transferable format marked" });
          continue;
        }
        if (worthSeeingPassed >= 1) continue; // stays pending for tomorrow
        worthSeeingPassed++;
      }
      const keys = [`source:${s.kind}`];
      if (s.trackedAccountId) {
        const t = (await ctx.db.get(s.trackedAccountId)) as Doc<"trackedAccounts"> | null;
        if(!t || t.creatorId!==a.creatorId || t.status!=="active"){
          tasteDropped.push({signalId:s._id,why:"no longer watching this account"});
          continue;
        }
        keys.push(`account:@${t.handle.toLowerCase()}`);
      }
      const h = tasteHint(affinities, keys, now);
      if (h.hardNo && s.kind !== "win") {
        tasteDropped.push({ signalId: s._id, why: `taste: ${h.hardNo}` });
        // Beta silently downranks this source. A mixture of taps is not
        // evidence of three consecutive passes or a request to stop watching.
        if (!creator.beta && s.trackedAccountId && h.hardNo.includes("(@")) {
          const t = (await ctx.db.get(s.trackedAccountId)) as Doc<"trackedAccounts"> | null;
          if (t && t.status === "active" && !askStop.some((x) => x.trackedAccountId === t._id)) askStop.push({ trackedAccountId: t._id, handle: t.handle });
        }
        continue;
      }
      tasteHints[s._id] = h.hint;
      ranked.push({ s, rank: s.score * rankMultiplier(h.score) });
    }
    const candidates = ranked.sort((x, y) => y.rank - x.rank).slice(0, THRESHOLDS.candidatesPerDay).map((x) => x.s);
    // The explore slot (§13.10 (6)): one idea in five outside the core.
    const lastIdeas = (await ctx.db.query("ideas").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).order("desc").take(TASTE.exploreEvery)) as Doc<"ideas">[];
    const exploreOpen = lastIdeas.length >= TASTE.exploreEvery && !lastIdeas.some((i) => i.newForYou);
    return { rails, creator, candidates, tasteHints, tasteDropped, exploreOpen, askStop };
  },
});

export const setVerdicts = internalMutation({
  args: { verdicts: v.array(v.object({ signalId: v.id("signals"), verdict: v.union(v.literal("sent"), v.literal("held"), v.literal("dropped")), why: v.string() })) },
  handler: async (ctx, a): Promise<null> => {
    for (const x of a.verdicts) await ctx.db.patch(x.signalId, { verdict: x.verdict, why: x.why });
    return null;
  },
});

/** §13.11 (3): the trace of one scout pass, written to every candidate it judged. */
export const setInvestigation = internalMutation({
  args: { signalIds: v.array(v.id("signals")), trace: v.array(v.object({ tool: v.string(), params: v.any(), why: v.string(), credits: v.optional(v.number()), ms: v.number(), ok: v.boolean(), detail: v.optional(v.string()), result: v.optional(v.string()) })) },
  handler: async (ctx, a): Promise<null> => {
    for (const id of a.signalIds) await ctx.db.patch(id, { investigation: a.trace });
    return null;
  },
});
