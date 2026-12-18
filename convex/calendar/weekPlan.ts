/**
 * The Sunday plan (plan Sprint 4b). She drafts the week as rows, says it in one message,
 * and books all of it on one tap. Nothing reaches a calendar without the tap: `book` is
 * the consent, per block, through the same `confirm` every other block uses.
 *
 * The message is composed by code, not by a model: it is a list of times and hooks, and a
 * model asked to restate five times gets one wrong. Her voice is in the framing line only.
 */

import { APP_LINE } from "../onboarding/conversation";
import { pausedByThem } from "../core/paused";
import { phoneMenu } from "../core/burst";
import { liveBlocks } from "./liveness";
import { deviceBusyOf } from "./device";
import { v } from "convex/values";
import { HOURLY_SPREAD_MS, spreadDelays } from "../core/fanout";
import { eventDescription, ideaForEvent } from "./eventBody";
import { namesIt } from "../scout/stock";
import { nearbySource } from "../scout/local";
import { internalAction, internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { buildPostTimeModel } from "./postTime";
import { draftWeek, editMinutesFor, pickIdeas, type Slot } from "./planning";
import { localDateKey } from "./time";
import { habitsFor } from "./habits";
import { buildIcs } from "./ics";
import { localHourMinute } from "../scout/gate";
import { pairedRows } from "../core/schedule";
import { bare, clipWords } from "../lib/clip";
import { scrubPostIds } from "../core/plainLanguage";

const WEEKDAY: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
/** Sunday, on their clock, after the review has had its hour. */
export const PLAN_HOUR_LOCAL = 18;

/** Pure: per idea, how many earlier weeks' plans put it on a film block that was never filmed (withdrawn plans, deleted, aren't passed in). */
export function skippedPlans(blocks: Array<{ ideaId: string | null; planKey: string | null; kind: string; filmed: boolean }>, thisKey: string): Map<string, number> {
  const filmed = new Set(blocks.filter((b) => b.filmed && b.ideaId).map((b) => b.ideaId!));
  const weeks = new Map<string, Set<string>>();
  for (const b of blocks) {
    if (!b.ideaId || !b.planKey || b.planKey === thisKey || b.kind !== "film" || filmed.has(b.ideaId)) continue;
    weeks.set(b.ideaId, (weeks.get(b.ideaId) ?? new Set()).add(b.planKey));
  }
  return new Map([...weeks].map(([id, keys]) => [id, keys.size]));
}

export const inputsFor = internalQuery({
  args: { creatorId: v.id("creators"), now: v.number() },
  handler: async (ctx, a) => {
    const creator = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    if (!creator) return null;
    const tz = creator.timezone;
    const dossier = creator.dossier as { cadence?: { postsPerWeek?: number; filmingDays?: string[]; bestHoursLocal?: number[] }; fingerprint?: { medianCutSeconds?: number | "unknown" } } | undefined;
    const posts = (await ctx.db.query("ownPosts").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).order("desc").take(60)) as Doc<"ownPosts">[];
    const model = buildPostTimeModel(posts.filter(p => p.promotedAt === undefined).map((p) => ({ createTime: p.createTime, multiple: p.reachMultiple ?? p.multiple ?? null })), tz);
    const horizon = a.now + 9 * 86_400_000;
    const events = (await ctx.db.query("calendarEvents").withIndex("by_creator_start", (q) => q.eq("creatorId", a.creatorId).gte("start", a.now - 86_400_000).lte("start", horizon)).take(200)) as Doc<"calendarEvents">[];
    const blocks = (await ctx.db.query("calendarBlocks").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId).gte("start", a.now - 86_400_000)).take(200)) as Doc<"calendarBlocks">[];
    const ideas = (await ctx.db.query("ideas").withIndex("by_creator_status", (q) => q.eq("creatorId", a.creatorId).eq("status", "sent")).order("desc").take(40)) as Doc<"ideas">[];
    const hearted = (await ctx.db.query("ideas").withIndex("by_creator_status", (q) => q.eq("creatorId", a.creatorId).eq("status", "hearted")).order("desc").take(40)) as Doc<"ideas">[];
    // Earlier weeks' plans each idea sat in without being filmed (planning.pickIdeas leaves the stale ones out).
    const past = (await ctx.db.query("calendarBlocks").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId).gte("start", a.now - 60 * 86_400_000).lt("start", a.now - 86_400_000)).take(400)) as Doc<"calendarBlocks">[];
    const thisKey = planKeyFor(a.now, tz);
    const skipped = skippedPlans(past.filter((b) => b.status !== "deleted").map((b) => ({ ideaId: b.ideaId ? String(b.ideaId) : null, planKey: b.planKey ?? null, kind: b.kind, filmed: Boolean(b.filmedAt) })), thisKey);
    // What each idea is for, when that's dated inside the window: a "soon" idea names it (about); a local idea links its page and names it.
    const today = new Date(a.now).toISOString().slice(0, 10);
    const source = nearbySource(creator, a.now);
    const local = source ? (await ctx.db.query("localEvents").withIndex("by_creator_date", (q) => q.eq("creatorId", a.creatorId).gte("date", today).lte("date", new Date(horizon).toISOString().slice(0, 10))).take(20)).filter((event) => event.scope === source.scope) : [];
    const dated = [
      ...local.map((e) => ({ title: e.title, date: e.date, url: e.url })),
      ...events.filter((e) => e.status === "active" && e.start >= a.now).map((e) => ({ title: e.title, date: new Date(e.start).toISOString().slice(0, 10), url: "" })),
    ];
    const dueOf = (i: Doc<"ideas">): string | null => {
      const about = (i.version as { about?: string } | undefined)?.about;
      const text = `${(i.version as { hook?: string } | undefined)?.hook ?? i.messageText} ${(i.version as { why?: string } | undefined)?.why ?? ""}`;
      const hit = dated.find((e) => e.title === about) ?? dated.find((e) => e.url && i.evidenceLinks[0] === e.url && namesIt(text, e.title));
      return hit?.date ?? null;
    };
    const habits = await habitsFor(ctx, creator, a.now);
    const experiment = creator.experiments.filter((e) => !(e as { result?: string }).result).slice(-1)[0]?.text ?? null;
    const medianCut = dossier?.fingerprint?.medianCutSeconds;
    return {
      timezone: tz,
      // Sprint 4f: a running growth plan sets the cadence before the dossier does.
      postsPerWeek: (["running", "proposed"].includes((creator.growthPlan as { status?: string; postsPerWeek?: number } | undefined)?.status ?? "") ? (creator.growthPlan as { postsPerWeek?: number }).postsPerWeek : undefined) ?? dossier?.cadence?.postsPerWeek ?? 2,
      // Their habits from real blocks come first; the dossier's read of their catalogue second.
      // What they told her beats what she inferred (2026-10-01): their words, then habits from real blocks, then the catalogue.
      filmDays: creator.filmPrefs?.days.length ? creator.filmPrefs.days : habits.days.length ? habits.days : (dossier?.cadence?.filmingDays ?? []).map((d) => WEEKDAY[d.slice(0, 3).toLowerCase()]).filter((n): n is number => typeof n === "number"),
      filmHour: creator.filmPrefs?.hour ?? habits.hour,
      editMinutes: editMinutesFor({ medianCutSeconds: typeof medianCut === "number" ? medianCut : null }, creator.noEditBlock),
      busy: [
        ...events.filter((e) => e.status === "active" && !e.allDay).map((e) => ({ start: e.start, end: e.end })),
        ...blocks.filter((b) => b.status !== "deleted").map((b) => ({ start: b.start, end: b.end })),
        // Busy times from their iPhone's calendar, start and end only (calendar/device).
        ...deviceBusyOf(creator, a.now),
      ],
      model,
      ideas: [...hearted, ...ideas].filter(i => !i.project || i.project.stage === "planned").map((i) => ({
        ideaId: String(i._id),
        hook: clipWords((i.version as { hook?: string } | undefined)?.hook ?? i.messageText, 90),
        // The why: a seeded idea carries it in its version; a scout idea carries it as fitWhy (live 2026-09-07: the plan line had none).
        why: ((i.version as { why?: string } | undefined)?.why || i.fitWhy) ? scrubPostIds(((i.version as { why?: string } | undefined)?.why || i.fitWhy) as string) : null,
        // "saved" is a tap on an idea; it lives as `savedAt`, not as a status.
        status: i.savedAt ? "saved" : i.status,
        savedAt: i.savedAt ?? null,
        sentAt: i.sentAt ?? null,
        skippedPlans: skipped.get(String(i._id)) ?? 0,
        due: dueOf(i),
        // The idea from her first texts (onboarding/firstRead saveOpeningIdea): it leads day one's plan.
        opening: (i.version as { from?: string } | undefined)?.from === "first_read",
      })),
      experiment,
      // A calendar she can read and write: Google, or their iPhone's (2026-11-23: the first plan says how to connect one).
      calendarConnected: (await ctx.db.query("connections").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId).eq("provider", "google_calendar")).first())?.status === "connected" || creator.deviceCalendar?.status === "granted",
      alreadyPlanned: blocks.some((b) => b.planKey === planKeyFor(a.now, tz) && b.status !== "deleted"),
    };
  },
});

export function planKeyFor(now: number, tz: string): string {
  return `week:${localDateKey(now, tz)}`;
}

export const write = internalMutation({
  args: { creatorId: v.id("creators"), planKey: v.string(), slots: v.any() },
  handler: async (ctx, a): Promise<{ blockIds: Id<"calendarBlocks">[]; duplicate?: boolean }> => {
    // One week per plan key, even when two drafts race (2026-10-13: a creator whose first read ran twice could
    // get two first weeks). Inside the mutation, so the second writer always sees the first.
    const already = (await ctx.db.query("calendarBlocks").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).collect()) as Doc<"calendarBlocks">[];
    if (already.some((b) => b.planKey === a.planKey && b.status !== "deleted")) return { blockIds: [], duplicate: true };
    const now = Date.now();
    const ids: Id<"calendarBlocks">[] = [];
    for (const s of a.slots as Slot[]) {
      const ideaId = s.ideaId ? (s.ideaId as Id<"ideas">) : undefined;
      const title = clipWords(s.experiment ? `film (experiment): ${bare(s.hook)}` : `film: ${bare(s.hook)}`, 80);
      ids.push(await ctx.db.insert("calendarBlocks", { creatorId: a.creatorId, kind: "film", start: s.film.start, end: s.film.end, title, ideaId, planKey: a.planKey, status: "proposed", createdAt: now }));
      if (s.edit) ids.push(await ctx.db.insert("calendarBlocks", { creatorId: a.creatorId, kind: "edit", start: s.edit.start, end: s.edit.end, title: clipWords(`edit: ${bare(s.hook)}`, 80), ideaId, planKey: a.planKey, status: "proposed", createdAt: now }));
      ids.push(await ctx.db.insert("calendarBlocks", { creatorId: a.creatorId, kind: "post", start: s.post.at, end: s.post.at + 15 * 60_000, title: clipWords(`post: ${bare(s.hook)}`, 80), ideaId, planKey: a.planKey, status: "proposed", createdAt: now }));
    }
    return { blockIds: ids };
  },
});

/** The week, as she'd text it. Deterministic. */
/**
 * What to call the week, from when its sessions actually fall (day sim, 2026-10-01: a Thursday ask got
 * "next week" for sessions on Friday and Saturday). Pure.
 */
export function weekLabel(slots: Slot[], now: number, tz: string, restOfWeek: boolean): string {
  if (restOfWeek) return "the rest of this week";
  const first = slots.reduce((t, s) => Math.min(t, s.film.start), Infinity);
  if (!Number.isFinite(first)) return "next week";
  const daysOut = Math.round((Date.parse(localDateKey(first, tz)) - Date.parse(localDateKey(now, tz))) / 86_400_000);
  // Days until Sunday, the week's last day (0 on a Sunday: Monday is next week).
  const weekday = new Date(`${localDateKey(now, tz)}T12:00:00Z`).getUTCDay();
  return daysOut <= (7 - weekday) % 7 ? "this week" : "next week";
}

/** Pure: the opening's idea first, the rest in their order (its film day is the soonest one). */
export function openingFirst<T extends { ideaId: string | null }>(picked: T[], ideas: Array<{ ideaId: string; opening?: boolean }>): T[] {
  const opening = new Set(ideas.filter((i) => i.opening).map((i) => i.ideaId));
  return [...picked.filter((p) => p.ideaId && opening.has(p.ideaId)), ...picked.filter((p) => !(p.ideaId && opening.has(p.ideaId)))];
}

/** The first plan's links (2026-11-23): where the week lives in the app, and how to connect a calendar if they haven't. */
export interface WeekLinks { app?: string; calendar?: string }

export function composeWeek(slots: Slot[], tz: string, fromHistory: boolean, label = "next week", opener?: string, first = false, links: WeekLinks = {}): string {
  const lines = slots.map((s) => {
    const day = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(s.film.start).toLowerCase();
    const t = (e: number) => new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(e).toLowerCase().replace(":00", "");
    // The why rides the line when it's in plain words (2026-09-07: a line with no why felt generic). One
    // carrying a stat stays in the app and on the calendar event (2026-10-02: "(hit 1.77x on the panic
    // order)" in a text read as a spreadsheet).
    // One written about them ("combines her strongest format…", live 2026-10-13) is a note, not a text: it stays in the app.
    // One line a post (2026-10-21: long reasons made a wall). A short why, written to them, still rides the line
    // (2026-09-07: no why felt generic); a long one, one with a stat, or one written about them stays in the app.
    const why = s.why && s.why.length <= 70 && !/\d/.test(s.why) && !/\b(she|her|hers|he|his|they|their|the creator)\b/i.test(s.why) ? ` (${s.why})` : "";
    // The post's day when it isn't the film day (2026-11-12: "film 5 pm, post 4 pm" read as posting before filming).
    const postDay = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(s.post.at).toLowerCase();
    return `${day}: ${s.hook}${why}${s.experiment ? " (this week's experiment)" : ""}. film ${t(s.film.start)}, post ${postDay === day ? "" : `${postDay} `}${t(s.post.at)}`;
  });
  const basis = fromHistory ? "post times are when your people are on." : "post times are a guess until i've seen more of your posts.";
  // Separate texts, the way a person would send it: the month (if any), the week, the ask.
  return [
    ...(opener ? [opener] : []),
    `${label}, ${slots.length} post${slots.length === 1 ? "" : "s"}:\n${lines.join("\n")}`,
    first && links.calendar
      ? `${basis} it's all in your Maya app: ${links.app ?? links.calendar}\nconnect your calendar there and i'll fit these around your week: ${links.calendar}\nor want me to just book them?`
      : `${basis}${first ? (links.app ? ` your week's in the app: ${links.app}` : ` ${APP_LINE}`) : ""} want them on your calendar?`,
  ].join("\n---\n");
}

/** Days from tomorrow through the coming Sunday, inclusive, on their clock. Sunday → 7 (next week). */
export function daysLeftInWeek(now: number, tz: string): number {
  const weekday = new Date(new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now)).getDay();
  return weekday === 0 ? 7 : 7 - weekday;
}

export const draft = internalAction({
  args: { creatorId: v.id("creators"), now: v.optional(v.number()), force: v.optional(v.boolean()), requestedBy: v.optional(v.id("messages")), horizon: v.optional(v.union(v.literal("first"), v.literal("next_week"))), opener: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ sent: boolean; reason: string; planKey?: string; slots?: number }> => {
    const now = a.now ?? Date.now();
    const g = await ctx.runQuery(internal.scout.gate.railsFor, { creatorId: a.creatorId, now });
    if (!g) return { sent: false, reason: "creator not found" };
    // Paired and on a live plan; the daily cap does not apply to the week's one message.
    if (!g.creator.channel.paired) return { sent: false, reason: "not paired" };
    if (pausedByThem(g.creator)) return { sent: false, reason: "they asked her to stop texting first" };
    if (["canceled", "deleting"].includes(g.creator.plan.status)) return { sent: false, reason: `plan is ${g.creator.plan.status}` };
    // Night (2026-10-01): a plan held at send used to be written anyway and never sent. It waits for
    // morning whole; the first ideas are already in their app.
    const quiet = await ctx.runQuery(internal.core.messages.quietNow, { creatorId: a.creatorId, now });
    if (quiet.quiet) {
      await ctx.scheduler.runAt(quiet.endsAt + 15 * 60_000, internal.calendar.weekPlan.draft, { creatorId: a.creatorId, horizon: a.horizon, opener: a.opener, force: a.force, requestedBy: a.requestedBy });
      return { sent: false, reason: "quiet hours; planned for the morning" };
    }
    if ((g.creator.beta || g.creator.attentionPace) && !a.requestedBy) {
      const held = await ctx.runQuery(internal.core.messages.startHeld, { creatorId: a.creatorId, kind: "plan", now });
      if (held) return { sent: false, reason: held };
    }
    const inp = await ctx.runQuery(internal.calendar.weekPlan.inputsFor, { creatorId: a.creatorId, now });
    if (!inp) return { sent: false, reason: "creator not found" };
    if (inp.alreadyPlanned && !a.force) return { sent: false, reason: "this week is already planned" };
    // They said no plans (core/routines setWeekPlans): only one they ask for goes out.
    if (g.creator.weekPlansOffAt && !a.force) return { sent: false, reason: "they turned week plans off" };
    // A weekly plan goes to people who use plans (2026-11-02): Adina got three and booked none, and each one
    // was a text into silence. The first one is part of meeting her; after two weeks, they need to have
    // booked one, or ask ("plan my week" → force).
    if (!a.force && a.horizon !== "first" && !(await ctx.runQuery(internal.calendar.weekPlan.usesPlans, { creatorId: a.creatorId, now }))) {
      return { sent: false, reason: "they haven't booked a plan; the week waits until they ask" };
    }
    // Fresh ideas first (scout/stock): a plan built only from what's left repeats itself (season sim, 2026-11-12).
    let inpNow = inp;
    // Day one has its own tuned seeding (calendar/firstIdeas) below.
    if (!g.creator.beta && a.horizon !== "first") try {
      const up = await ctx.runAction(internal.scout.stock.topUp, { creatorId: a.creatorId, now });
      if (up.added > 0) inpNow = (await ctx.runQuery(internal.calendar.weekPlan.inputsFor, { creatorId: a.creatorId, now })) ?? inp;
    } catch (e) {
      console.error(`[weekPlan] stock top-up failed for ${a.creatorId}: ${e instanceof Error ? e.message : String(e)}`);
    }
    let picked = pickIdeas(inpNow.ideas, Math.max(1, Math.min(5, Math.round(inpNow.postsPerWeek) || 1)), inpNow.experiment);
    const want = Math.max(1, Math.min(5, Math.round(inp.postsPerWeek) || 1));
    if (picked.filter((x) => !x.experiment).length < want && (a.horizon === "first" || g.creator.beta)) {
      // Day one: the opening's idea leads (it's the newest sent), and the rest of the week is seeded from their own
      // posts (2026-11-23: with only the opening idea, the first week would have had one post).
      const selection = picked.filter(x => !x.experiment);
      const request = { creatorId: a.creatorId, n: want - selection.length, avoid: selection.map(x => x.hook) };
      const seeded = g.creator.beta
        ? await ctx.runAction(internal.calendar.creatorBriefs.generate, { ...request, opening: false })
        : await ctx.runAction(internal.calendar.firstIdeas.seed, request);
      if (seeded.seeded > 0) {
        const again = await ctx.runQuery(internal.calendar.weekPlan.inputsFor, { creatorId: a.creatorId, now });
        if (again) picked = pickIdeas(again.ideas, Math.max(1, Math.min(5, Math.round(again.postsPerWeek) || 1)), again.experiment);
      }
    }
    if (picked.length === 0) return { sent: false, reason: "nothing to plan with: no ideas and no experiment" };
    if (a.horizon === "first") picked = openingFirst(picked, ((await ctx.runQuery(internal.calendar.weekPlan.inputsFor, { creatorId: a.creatorId, now })) ?? inpNow).ideas);
    // Day one is a working day: the first plan covers the rest of THIS week when at least
    // two days are left, otherwise next week, right now rather than on Sunday.
    const left = daysLeftInWeek(now, inp.timezone);
    const restOfWeek = a.horizon === "first" && left >= 2 && left < 7;
    const days = restOfWeek ? left : 7;
    const slots = draftWeek({ now, timeZone: inp.timezone, postsPerWeek: inp.postsPerWeek, filmDays: inp.filmDays, filmHour: inp.filmHour, editMinutes: inp.editMinutes, busy: inp.busy, model: inp.model, ideas: picked, days });
    if (slots.length === 0) return { sent: false, reason: "no free time found in the week" };
    const planKey = planKeyFor(now, inp.timezone);
    const written = await ctx.runMutation(internal.calendar.weekPlan.write, { creatorId: a.creatorId, planKey, slots });
    if (written.duplicate) return { sent: false, reason: "this week is already planned" };
    const base = (process.env.APP_URL ?? "").replace(/\/$/, "");
    const links: WeekLinks = base ? { app: `${base}/app/today`, ...(inp.calendarConnected ? {} : { calendar: `${base}/app/calendar` }) } : {};
    const body = composeWeek(slots, inp.timezone, slots.every((x) => x.post.fromHistory), weekLabel(slots, now, inp.timezone, restOfWeek), a.opener, a.horizon === "first", links);
    if (a.horizon === "first") await ctx.runMutation(internal.scout.firstWeek.markStep, { creatorId: a.creatorId, step: "first_plan" });
    // One question for the whole week: this IS the open question, and it supersedes any other.
    await ctx.runMutation(internal.core.messages.closeOpen, { creatorId: a.creatorId });
    const r = await ctx.runMutation(internal.core.messages.send, {
      creatorId: a.creatorId, surface: "telegram", body, dedupeKey: `plan:${planKey}`, proactive: true, kind: "plan", awaitingAnswer: true,
      request: a.requestedBy ? { messageId: a.requestedBy } : undefined,
      buttons: [{ id: `plan:${planKey}:book`, label: "book it" }, { id: `plan:${planKey}:skip`, label: "not this week" }],
    });
    // Held at send (2026-11-02): a plan nobody was told about must not sit in their app as shoots.
    if (!r.sent && !r.messageId) {
      await ctx.runMutation(internal.calendar.weekPlan.skip, { creatorId: a.creatorId, planKey });
      return { sent: false, reason: `held: ${r.held ?? "not sent"}` };
    }
    return { sent: true, reason: "planned", planKey, slots: slots.length };
  },
});

/** How long after pairing a plan goes without their having booked one: the first weeks are when they try it. */
export const PLAN_TRIAL_MS = 14 * 86_400_000;

/** Do they use her plans: in their first two weeks, or they've booked (or moved) a block of one. */
export const usesPlans = internalQuery({
  args: { creatorId: v.id("creators"), now: v.number() },
  handler: async (ctx, a): Promise<boolean> => {
    const c = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    if (!c) return false;
    // No pairing time recorded (older rows): treated as still trying plans; the send budget still holds it.
    if (!c.channel.pairedAt || a.now - c.channel.pairedAt < PLAN_TRIAL_MS) return true;
    const blocks = (await ctx.db.query("calendarBlocks").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).order("desc").take(200)) as Doc<"calendarBlocks">[];
    return blocks.some((b) => b.status === "confirmed" || b.status === "moved");
  },
});

export const blocksOf = internalQuery({
  args: { creatorId: v.id("creators"), planKey: v.string() },
  handler: async (ctx, a): Promise<Doc<"calendarBlocks">[]> =>
    ((await ctx.db.query("calendarBlocks").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).take(300)) as Doc<"calendarBlocks">[]).filter((b) => b.planKey === a.planKey && b.status !== "deleted"),
});

/** One phone choice covers exactly the version of the week they were offered.
 * Validate the entire set before changing the first block. Calendar providers
 * run afterwards and can still fail independently of this local transaction. */
export const phoneDecision = internalMutation({
  args: {
    creatorId: v.id("creators"), planKey: v.string(), messageId: v.id("messages"),
    choice: v.union(v.literal("book"), v.literal("skip")),
  },
  handler: async (ctx, a): Promise<
    { ok: true; blocks: Doc<"calendarBlocks">[] } |
    { ok: false; reason: "phone choice no longer current" | "phone plan changed" }
  > => {
    const stale = { ok: false, reason: "phone choice no longer current" } as const;
    const changed = { ok: false, reason: "phone plan changed" } as const;
    const now = Date.now();
    const selection = await ctx.db.get(a.messageId);
    if (!selection || selection.creatorId !== a.creatorId || selection.direction !== "in" ||
        selection.surface !== "imessage" || selection.kind !== "button" ||
        selection.body !== `plan:${a.planKey}:${a.choice}`) return stale;
    const display = await phoneMenu(ctx, a.creatorId, now, selection.ts, selection);
    if (!display) return stale;
    // A clarification may repeat the labels. It must never approve a replacement
    // plan with the same date, or revive a withdrawn/failed original message.
    const original = await ctx.db.query("messages").withIndex("by_creator_and_dedupe",
      q => q.eq("creatorId", a.creatorId).eq("dedupeKey", `plan:${a.planKey}`)).first();
    if (!original || original.kind !== "plan" || original.direction !== "out" || original.surface !== "imessage" ||
        (original._id !== display._id && !display.dedupeKey?.startsWith("menu-clarify:")) ||
        (original.contactEpoch ?? 0) !== (selection.contactEpoch ?? 0) || original.deliveredAt === undefined ||
        original.deliveredAt > selection.ts || original.withdrawnAt !== undefined || original.failedReceiptAt !== undefined ||
        original.heldReason !== undefined || original.deliveryError !== undefined ||
        !original.buttons?.some(b => b.id === selection.body)) return stale;

    // A plan key can have retired versions. All blocks written together share
    // createdAt. Include deleted rows so a partial week never passes as intact.
    const versions = await ctx.db.query("calendarBlocks").withIndex("by_creator", q => q.eq("creatorId", a.creatorId))
      .filter(q => q.eq(q.field("planKey"), a.planKey)).take(65);
    if (!versions.length || versions.length > 64) return changed;
    const latest = Math.max(...versions.map(b => b.createdAt));
    const blocks = versions.filter(b => b.createdAt === latest);
    if (versions.some(b => b.createdAt !== latest && b.status !== "deleted") ||
        blocks.some(b => b._creationTime > original._creationTime || b.status !== "proposed" ||
          b.consentAt !== undefined || (b.rev ?? 0) !== 0 || b.start <= now || b.end <= b.start) ||
        (await liveBlocks(ctx, a.creatorId, blocks)).length !== blocks.length) return changed;

    for (const block of blocks) {
      if (a.choice === "book") await ctx.db.patch(block._id, { consentAt: now });
      else await ctx.db.patch(block._id, { status: "deleted", rev: (block.rev ?? 0) + 1 });
    }
    return { ok: true, blocks };
  },
});

/** Their tap: consent on every block, the calendar writes where connected, reminders scheduled. */
export const book = internalAction({
  args: { creatorId: v.id("creators"), planKey: v.string(), phoneApproval: v.optional(v.id("messages")) },
  handler: async (ctx, a): Promise<{ booked: number; written: number; reason?: string }> => {
    const authorized = a.phoneApproval ? await ctx.runMutation(internal.calendar.weekPlan.phoneDecision, {
      creatorId: a.creatorId, planKey: a.planKey, choice: "book", messageId: a.phoneApproval,
    }) : null;
    if (authorized && !authorized.ok) return { booked: 0, written: 0, reason: authorized.reason };
    const blocks = authorized?.blocks ?? await ctx.runQuery(internal.calendar.weekPlan.blocksOf, { creatorId: a.creatorId, planKey: a.planKey });
    if (blocks.length === 0) return { booked: 0, written: 0, reason: "no plan under that key" };
    let written = 0;
    for (const b of blocks) {
      const r = await ctx.runAction(internal.calendar.blocks.confirm, { blockId: b._id });
      if (r.ok) written++;
      if (b.kind === "film" || b.kind === "post") await ctx.runAction(internal.calendar.reminders.scheduleFor, { blockId: b._id });
    }
    /**
     * No calendar connected: the blocks travel as a calendar file instead (the no-OAuth path;
     * this is why Apple Calendar via CalDAV is cut). Best effort, and only when there is a
     * real chat to send it to; the reminders work either way.
     */
    if (written === 0 && !a.phoneApproval) {
      const chat = await ctx.runQuery(internal.calendar.weekPlan.chatFor, { creatorId: a.creatorId });
      if (chat?.telegramChatId) {
        const { resolveTelegramBotIdentity, sendTelegramDocument } = await import("../integrations/telegram/client");
        const identity = resolveTelegramBotIdentity();
        if (identity) {
          const withNotes: Array<{ id: string; kind: "film" | "edit" | "post"; title: string; start: number; end: number; description: string }> = [];
          for (const b of blocks) {
            const c = await ctx.runQuery(internal.calendar.blocks.eventContext, { blockId: b._id });
            withNotes.push({ id: String(b._id), kind: b.kind, title: b.title, start: b.start, end: b.end, description: eventDescription({ kind: b.kind, idea: ideaForEvent(c?.idea), title: b.title }) });
          }
          const ics = buildIcs(withNotes, Date.now());
          const ok = await sendTelegramDocument(identity, { chatId: chat.telegramChatId, filename: `maya-${a.planKey.replace("week:", "")}.ics`, content: ics, caption: "tap to add the week to your calendar. move anything and tell me; i'll follow." });
          if (ok) await ctx.runMutation(internal.core.messages.send, { creatorId: a.creatorId, surface: "telegram", body: "sent you the week as a calendar file.", dedupeKey: `plan:${a.planKey}:ics`, proactive: false, kind: "status" });
        }
      }
    }
    return { booked: blocks.length, written };
  },
});

export const chatFor = internalQuery({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ telegramChatId: string | null } | null> => {
    const c = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    return c?.channel.paired && c.channel.kind !== "imessage" ? { telegramChatId: c.telegramChatId ?? null } : null;
  },
});

export const skip = internalMutation({
  args: { creatorId: v.id("creators"), planKey: v.string() },
  handler: async (ctx, a): Promise<{ dropped: number }> => {
    const blocks = ((await ctx.db.query("calendarBlocks").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).take(300)) as Doc<"calendarBlocks">[]).filter((b) => b.planKey === a.planKey && b.status !== "deleted");
    for (const b of blocks) await ctx.db.patch(b._id, { status: "deleted", rev: (b.rev ?? 0) + 1 });
    return { dropped: blocks.length };
  },
});

export const due = internalQuery({
  args: { now: v.number() },
  handler: async (ctx, a): Promise<Id<"creators">[]> => {
    // S0 #3: this read `creators.take(500)`, so creator 501 silently never got a week plan.
    return (await pairedRows(ctx))
      .filter((c) => c.hasDossier)
      .filter((c) => {
        const { hour } = localHourMinute(a.now, c.timezone);
        const weekday = new Date(new Intl.DateTimeFormat("en-US", { timeZone: c.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(a.now)).getDay();
        return weekday === 0 && hour === PLAN_HOUR_LOCAL;
      })
      .map((c) => c.creatorId);
  },
});

/** Hourly: whoever is at Sunday PLAN_HOUR_LOCAL on their own clock gets their week. */
export const runAll = internalAction({
  args: {},
  handler: async (ctx): Promise<{ due: number; planned: number }> => {
    const now = Date.now();
    const ids = await ctx.runQuery(internal.calendar.weekPlan.due, { now });
    // S0: fanned out (a sequential loop hit the 10-minute action limit). `now` travels with each
    // so a delayed draft still plans the week it was due for.
    const delays = spreadDelays(ids.length, HOURLY_SPREAD_MS);
    for (let i = 0; i < ids.length; i++) await ctx.scheduler.runAfter(delays[i], internal.calendar.weekPlan.draft, { creatorId: ids[i], now });
    return { due: ids.length, planned: ids.length };
  },
});

