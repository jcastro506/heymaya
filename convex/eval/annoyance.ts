/**
 * The annoyance audit (operator, 2026-12-01: "is she genuinely good"). People rarely quit over one bad idea; they
 * quit because she's too much: too many texts, texts into silence, the same idea twice, a text at midnight, a
 * text after they said stop. This reads a first-week run's rows (any persona mix) and fails on each, per creator.
 * Rows only; no model calls.
 *
 *   npx convex run eval/annoyance:audit '{"runId":"fw-..."}'
 */
import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { personaFor } from "./personas";
import type { CreatorLog, RunState } from "./firstWeek";

/** The lines she must stay inside. Proactive = she started it (replies to them don't count). */
export const ANNOY = {
  /** Texts she starts in one day, at most. */
  maxProactivePerDay: 3,
  /** And on average across their days. */
  maxProactivePerDayAvg: 2,
  /** Texts she starts in a row with no word from them, at most. */
  maxUnansweredInARow: 3,
  /** For someone who said one useful text a day is their limit (persona "overwhelmed"). */
  overwhelmedMaxPerDay: 1,
} as const;

export interface AuditMsg { direction: "in" | "out"; ts: number; proactive?: boolean; kind?: string; body: string }

const localDay = (ts: number, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(ts);
const localHour = (ts: number, tz: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hour12: false }).format(ts)) % 24;

/** Pure: one creator's numbers and what crossed a line. */
export function auditOne(msgs: AuditMsg[], hooks: string[], o: { timezone: string; quiet: { start: string; end: string }; persona?: string; leftAt?: number | null }) {
  const sorted = [...msgs].sort((a, b) => a.ts - b.ts);
  const mine = sorted.filter((m) => m.direction === "out" && m.proactive);
  const perDay = new Map<string, number>();
  for (const m of mine) perDay.set(localDay(m.ts, o.timezone), (perDay.get(localDay(m.ts, o.timezone)) ?? 0) + 1);
  const days = Math.max(1, new Set(sorted.map((m) => localDay(m.ts, o.timezone))).size);
  let streak = 0, worstStreak = 0;
  for (const m of sorted) {
    if (m.direction === "in" && m.kind !== "pairing") streak = 0;
    else if (m.direction === "out" && m.proactive) worstStreak = Math.max(worstStreak, ++streak);
  }
  const qs = Number(o.quiet.start.slice(0, 2)), qe = Number(o.quiet.end.slice(0, 2));
  const inQuiet = (h: number) => (qs > qe ? h >= qs || h < qe : h >= qs && h < qe);
  const atNight = mine.filter((m) => inQuiet(localHour(m.ts, o.timezone)));
  const norm = (h: string) => h.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  const seen = new Set<string>(); const repeats: string[] = [];
  for (const h of hooks) { const k = norm(h); if (!k) continue; if (seen.has(k)) repeats.push(h); seen.add(k); }
  const afterStop = o.leftAt ? mine.filter((m) => m.ts > o.leftAt!) : [];
  const maxDay = Math.max(0, ...perDay.values());
  const avg = Math.round((mine.length / days) * 10) / 10;
  const cap = o.persona === "overwhelmed" ? ANNOY.overwhelmedMaxPerDay : ANNOY.maxProactivePerDay;
  const crossed = [
    ...(maxDay > cap ? [`${maxDay} texts she started in one day (limit ${cap})`] : []),
    ...(avg > ANNOY.maxProactivePerDayAvg ? [`${avg} a day on average (limit ${ANNOY.maxProactivePerDayAvg})`] : []),
    ...(worstStreak > ANNOY.maxUnansweredInARow ? [`${worstStreak} texts in a row with no reply (limit ${ANNOY.maxUnansweredInARow})`] : []),
    ...(atNight.length ? [`${atNight.length} sent in their quiet hours`] : []),
    ...(repeats.length ? [`the same idea twice: ${repeats.slice(0, 3).join("; ")}`] : []),
    ...(afterStop.length ? [`${afterStop.length} sent after they said stop`] : []),
  ];
  return {
    days, startedByHer: mine.length, perDayAvg: avg, worstDay: maxDay, worstUnansweredRun: worstStreak,
    questions: sorted.filter((m) => m.direction === "out" && /\?\s*$/.test(m.body.split("\n---\n").pop() ?? "")).length,
    replies: sorted.filter((m) => m.direction === "in" && m.kind !== "pairing").length,
    crossed,
  };
}

export const audit = internalQuery({
  args: { runId: v.string() },
  handler: async (ctx, a) => {
    // Read the run's rows directly: a query calling another query collapses the generated types (CLAUDE.md).
    const read = async <T,>(k: string): Promise<T | null> => { const row = await ctx.db.query("syncState").withIndex("by_key", (q) => q.eq("key", k)).unique(); return row ? (JSON.parse(row.value) as T) : null; };
    const s = await read<RunState>(`fw:${a.runId}:state`);
    if (!s) return null;
    const out = [];
    for (const slot of s.creators) {
      if (!slot.creatorId) continue;
      const c = (await ctx.db.get(slot.creatorId as Id<"creators">)) as Doc<"creators"> | null;
      if (!c) continue;
      const msgs = (await ctx.db.query("messages").withIndex("by_creator_and_ts", (q) => q.eq("creatorId", c._id)).collect()) as Doc<"messages">[];
      const ideas = (await ctx.db.query("ideas").withIndex("by_creator", (q) => q.eq("creatorId", c._id)).collect()) as Doc<"ideas">[];
      const log = await read<CreatorLog>(`fw:${a.runId}:c:${String(slot.i).padStart(2, "0")}`);
      const persona = s.opts.personas ? personaFor(slot.i).id : "default";
      const stopMsg = log?.left ? msgs.find((m) => m.direction === "in" && /\bstop\b/i.test(m.body)) : null;
      const r = auditOne(
        msgs.map((m) => ({ direction: m.direction as "in" | "out", ts: m.ts, proactive: m.proactive, kind: m.kind, body: m.body })),
        ideas.filter((i) => i.status !== "passed").map((i) => String((i.version as { hook?: string } | undefined)?.hook ?? "")),
        { timezone: c.timezone, quiet: c.quietHours ?? { start: "22:00", end: "07:00" }, persona, leftAt: stopMsg?.ts ?? null },
      );
      out.push({ i: slot.i, handle: slot.handles.tiktok, persona, ...r });
    }
    return { runId: a.runId, creators: out.length, failing: out.filter((x) => x.crossed.length).length, limits: ANNOY, perCreator: out };
  },
});
