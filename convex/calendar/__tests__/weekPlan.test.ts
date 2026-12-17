/**
 * Sprint 4b, on rows: the plan is drafted as blocks and one message, booked on one tap,
 * reminded around, moved and dropped by tools, and every promise in the plan doc is asserted
 * here rather than in a prompt.
 */
import { convexTest } from "convex-test";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import schema from "../../schema";
import { internal } from "../../_generated/api";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { REMINDER } from "../reminders";
import { atLocalHour } from "../postTime";

beforeAll(() => { process.env.MODEL_FAKE = "1"; process.env.SCRAPE_FIXTURES = "spec"; });
afterEach(() => vi.useRealTimers());

const TZ = "America/New_York";
// Sunday 6 Sep 2026, 18:00 New York.
const SUNDAY_6PM = atLocalHour(Date.UTC(2026, 8, 6, 12, 0), 18, TZ);

async function creatorWithIdeas(t: ReturnType<typeof convexTest>, extra: Record<string, unknown> = {}) {
  const creatorId = await t.run((ctx) => seedCreator(ctx, "a", {
    timezone: TZ, channel: { paired: true }, plan: { status: "active", founding: true },
    dossier: { persona: { summary: "runner" }, keywords: ["running"], cadence: { postsPerWeek: 2, filmingDays: [], bestHoursLocal: [] }, fingerprint: { medianCutSeconds: 8 } },
    experiments: [{ id: "e1", text: "open on the shoe rack, not your face", proposedAt: SUNDAY_6PM - 86_400_000 }],
    ...extra,
  }));
  await t.run(async (ctx) => {
    for (const [i, hook] of ["the shoe rack list", "km vs miles"].entries()) {
      await ctx.db.insert("ideas", { creatorId, evidenceLinks: [], fit: "yes", fitWhy: "x", version: { hook }, messageText: hook, produced: { skillVersion: "t", model: "m", thresholdsVersion: "t" }, sentAt: SUNDAY_6PM - (i + 1) * 3_600_000, status: "sent", createdAt: SUNDAY_6PM - (i + 1) * 3_600_000 } as never);
    }
    for (let i = 1; i <= 4; i++) await ctx.db.insert("ownPosts", { creatorId, platform: "tiktok", postId: `p${i}`, url: `https://tiktok.com/@a/video/${i}`, createTime: atLocalHour(SUNDAY_6PM - i * 86_400_000, 19, TZ), contentType: "video", caption: "c", hashtags: [], metrics: { views: 1000, likes: 1, comments: 1, shares: 1 }, metricsAsOf: SUNDAY_6PM, source: "scrape", multiple: 2 } as never);
  });
  return creatorId;
}

describe("the Sunday plan", () => {
  it("drafts film, edit and post blocks per slot, and asks one question with a book button", async () => {
    const t = convexTest(schema, modules);
    vi.useFakeTimers({ now: SUNDAY_6PM, toFake: ["Date"] });
    const creatorId = await creatorWithIdeas(t);
    const r = await t.action(internal.calendar.weekPlan.draft, { creatorId, now: SUNDAY_6PM });
    expect(r.sent, r.reason).toBe(true);
    expect(r.slots).toBe(2);
    const blocks = await t.run((ctx) => ctx.db.query("calendarBlocks").collect());
    expect(blocks.filter((b) => b.kind === "film")).toHaveLength(2);
    expect(blocks.filter((b) => b.kind === "edit"), "editing block is default on").toHaveLength(2);
    expect(blocks.filter((b) => b.kind === "post")).toHaveLength(2);
    expect(blocks.every((b) => b.status === "proposed" && !b.consentAt), "nothing booked before the tap").toBe(true);
    expect(blocks.some((b) => b.title.includes("experiment")), "the experiment always gets a slot").toBe(true);
    const out = (await t.run((ctx) => ctx.db.query("messages").collect())).filter((m) => m.direction === "out");
    expect(out).toHaveLength(1);
    expect(out[0].kind).toBe("plan");
    expect(out[0].awaitingAnswer).toBe(true);
    expect(out[0].buttons?.map((b) => b.id.split(":").pop())).toEqual(["book", "skip"]);
    expect(out[0].body).toMatch(/post times are when your people are on/i);
    // Not twice for the same week.
    const again = await t.action(internal.calendar.weekPlan.draft, { creatorId, now: SUNDAY_6PM + 60_000 });
    expect(again.sent).toBe(false);
    expect(again.reason).toMatch(/already planned/);
  });

  it("'i don't edit' removes the editing block", async () => {
    const t = convexTest(schema, modules);
    vi.useFakeTimers({ now: SUNDAY_6PM, toFake: ["Date"] });
    const creatorId = await creatorWithIdeas(t, { noEditBlock: true });
    await t.action(internal.calendar.weekPlan.draft, { creatorId, now: SUNDAY_6PM });
    const blocks = await t.run((ctx) => ctx.db.query("calendarBlocks").collect());
    expect(blocks.filter((b) => b.kind === "edit")).toHaveLength(0);
  });

  it("book consents every block; skip drops them all", async () => {
    const t = convexTest(schema, modules);
    vi.useFakeTimers({ now: SUNDAY_6PM, toFake: ["Date"] });
    const creatorId = await creatorWithIdeas(t);
    const r = await t.action(internal.calendar.weekPlan.draft, { creatorId, now: SUNDAY_6PM });
    const b = await t.action(internal.calendar.weekPlan.book, { creatorId, planKey: r.planKey! });
    expect(b.booked).toBe(6);
    const blocks = await t.run((ctx) => ctx.db.query("calendarBlocks").collect());
    expect(blocks.every((x) => x.consentAt), "consent on every block").toBe(true);
    // No calendar connected: no external ids, and nothing threw.
    expect(blocks.every((x) => !x.externalEventId)).toBe(true);
    await t.mutation(internal.calendar.weekPlan.skip, { creatorId, planKey: r.planKey! });
    expect((await t.run((ctx) => ctx.db.query("calendarBlocks").collect())).every((x) => x.status === "deleted")).toBe(true);
  });

  it("cross-tenant: one creator's plan never touches another's blocks", async () => {
    const t = convexTest(schema, modules);
    vi.useFakeTimers({ now: SUNDAY_6PM, toFake: ["Date"] });
    const a = await creatorWithIdeas(t);
    const b = await t.run((ctx) => seedCreator(ctx, "b", { timezone: TZ, channel: { paired: true } }));
    const r = await t.action(internal.calendar.weekPlan.draft, { creatorId: a, now: SUNDAY_6PM });
    const stolen = await t.action(internal.calendar.weekPlan.book, { creatorId: b, planKey: r.planKey! });
    expect(stolen.booked).toBe(0);
    const blocks = await t.run((ctx) => ctx.db.query("calendarBlocks").collect());
    expect(blocks.every((x) => x.creatorId === a && !x.consentAt)).toBe(true);
  });
});

describe("the Sunday plan goes to people who use plans (2026-11-02)", () => {
  const PAIRED_LONG_AGO = SUNDAY_6PM - 30 * 86_400_000;
  it("after two weeks with nothing booked, no plan; one booked block, and it goes; asking always works", async () => {
    const t = convexTest(schema, modules);
    vi.useFakeTimers({ now: SUNDAY_6PM, toFake: ["Date"] });
    const creatorId = await creatorWithIdeas(t, { channel: { paired: true, pairedAt: PAIRED_LONG_AGO } });
    await t.run((ctx) => ctx.db.insert("messages", { creatorId, direction: "in", surface: "telegram", body: "hi", kind: "inbound", ts: SUNDAY_6PM - 3_600_000 }));
    const r = await t.action(internal.calendar.weekPlan.draft, { creatorId, now: SUNDAY_6PM });
    expect(r).toMatchObject({ sent: false, reason: expect.stringMatching(/haven't booked a plan/) });
    expect(await t.run((ctx) => ctx.db.query("calendarBlocks").collect()), "nothing written").toHaveLength(0);
    const asked = await t.action(internal.calendar.weekPlan.draft, { creatorId, now: SUNDAY_6PM, force: true });
    expect(asked.sent, asked.reason).toBe(true);
    const b = await t.run((ctx) => seedCreator(ctx, "b", { timezone: TZ, channel: { paired: true, pairedAt: PAIRED_LONG_AGO } }));
    await t.run((ctx) => ctx.db.insert("calendarBlocks", { creatorId: b, kind: "film", start: SUNDAY_6PM - 86_400_000, end: SUNDAY_6PM - 86_000_000, title: "film: x", status: "confirmed", createdAt: SUNDAY_6PM - 90_000_000 }));
    expect(await t.query(internal.calendar.weekPlan.usesPlans, { creatorId: b, now: SUNDAY_6PM })).toBe(true);
    expect(await t.query(internal.calendar.weekPlan.usesPlans, { creatorId, now: SUNDAY_6PM }), "cross-tenant: b's booking isn't a's").toBe(false);
  });

  it("a plan held at send leaves no shoots behind in their app", async () => {
    const t = convexTest(schema, modules);
    vi.useFakeTimers({ now: SUNDAY_6PM, toFake: ["Date"] });
    const creatorId = await creatorWithIdeas(t, { messagingPausedAt: undefined, hushedAt: SUNDAY_6PM - 60_000 });
    const r = await t.action(internal.calendar.weekPlan.draft, { creatorId, now: SUNDAY_6PM });
    expect(r).toMatchObject({ sent: false, reason: expect.stringMatching(/held: they said hold on/) });
    const blocks = await t.run((ctx) => ctx.db.query("calendarBlocks").collect());
    expect(blocks.every((x) => x.status === "deleted"), "every block dropped").toBe(true);
  });
});

describe("they said no plans, and she can't promise it without the row (2026-11-12)", () => {
  it("week_plans off holds the Sunday plan; asking still gets one; on brings it back", async () => {
    const t = convexTest(schema, modules);
    vi.useFakeTimers({ now: SUNDAY_6PM, toFake: ["Date"] });
    const creatorId = await creatorWithIdeas(t);
    const other = await t.run((ctx) => seedCreator(ctx, "other", { timezone: TZ, channel: { paired: true } }));
    expect((await t.mutation(internal.core.routines.setWeekPlans, { creatorId, on: false })).ok).toBe(true);
    const held = await t.action(internal.calendar.weekPlan.draft, { creatorId, now: SUNDAY_6PM });
    expect(held).toMatchObject({ sent: false, reason: "they turned week plans off" });
    expect(await t.run((ctx) => ctx.db.query("calendarBlocks").collect()), "nothing written").toHaveLength(0);
    expect((await t.run((ctx) => ctx.db.get(other)))?.weekPlansOffAt, "cross-tenant: only theirs").toBeUndefined();
    const asked = await t.action(internal.calendar.weekPlan.draft, { creatorId, now: SUNDAY_6PM, force: true });
    expect(asked.sent, asked.reason).toBe(true);
    await t.mutation(internal.core.routines.setWeekPlans, { creatorId, on: true });
    expect((await t.run((ctx) => ctx.db.get(creatorId)))?.weekPlansOffAt).toBeUndefined();
  });

  it("pause_texts is the same pause the word 'pause' sets, and resume undoes it", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await creatorWithIdeas(t);
    await t.mutation(internal.core.routines.setPaused, { creatorId, paused: true });
    const r = await t.action(internal.calendar.weekPlan.draft, { creatorId, now: SUNDAY_6PM });
    expect(r).toMatchObject({ sent: false, reason: "they asked her to stop texting first" });
    await t.mutation(internal.core.routines.setPaused, { creatorId, paused: false });
    expect((await t.run((ctx) => ctx.db.get(creatorId)))?.messagingPausedAt).toBeUndefined();
  });
});

describe("reminders around a booked block", () => {
  async function booked(t: ReturnType<typeof convexTest>, opts: { start: number; quiet?: { start: string; end: string } }) {
    const creatorId = await t.run((ctx) => seedCreator(ctx, "a", { timezone: TZ, channel: { paired: true }, plan: { status: "active", founding: true }, ...(opts.quiet ? { quietHours: opts.quiet } : {}) }));
    const ideaId = await t.run((ctx) => ctx.db.insert("ideas", { creatorId, evidenceLinks: [], fit: "yes", fitWhy: "x", version: { hook: "the shoe rack list", onScreenText: "5 things", lengthSec: 25 }, messageText: "m", produced: { skillVersion: "t", model: "m", thresholdsVersion: "t" }, sentAt: opts.start - 86_400_000, status: "sent", createdAt: opts.start - 86_400_000 } as never));
    const blockId = await t.mutation(internal.calendar.blocks.propose, { creatorId, kind: "film", start: opts.start, end: opts.start + 45 * 60_000, title: "film: the shoe rack list", ideaId });
    await t.mutation(internal.calendar.blocks.consent, { blockId });
    return { creatorId, blockId, ideaId };
  }
  const FILM = atLocalHour(Date.UTC(2026, 8, 8, 12, 0), 16, TZ); // Tuesday 4pm NY

  it("the check-in asks with three buttons, supersedes an open question, and never fires twice", async () => {
    const t = convexTest(schema, modules);
    vi.useFakeTimers({ now: FILM - 15 * 60_000, toFake: ["Date"] });
    const { creatorId, blockId } = await booked(t, { start: FILM });
    await t.mutation(internal.core.messages.send, { creatorId, surface: "telegram", body: "want the shot list?", dedupeKey: "q:1", proactive: true, kind: "scout", awaitingAnswer: true });
    const r = await t.action(internal.calendar.reminders.fire, { blockId, touch: "checkin", expectedStart: FILM });
    expect(r.sent, r.reason).toBe(true);
    const out = (await t.run((ctx) => ctx.db.query("messages").collect())).filter((m) => m.direction === "out");
    const ci = out.find((m) => m.kind === "reminder")!;
    expect(ci.buttons?.map((b) => b.id.split(":").pop())).toEqual(["yes", "push", "skip"]);
    expect(ci.awaitingAnswer).toBe(true);
    expect(out.find((m) => m.kind === "scout")?.awaitingAnswer, "this afternoon beats this morning's idea").toBe(false);
    // The shot list rides the check-in when no prep went out.
    expect(ci.body).toMatch(/shoe rack/);
    const twice = await t.action(internal.calendar.reminders.fire, { blockId, touch: "checkin", expectedStart: FILM });
    expect(twice.sent).toBe(false);
    expect(out.filter((m) => m.kind === "reminder")).toHaveLength(1);
  });

  it("a moved or dropped block produces nothing from a stale schedule", async () => {
    const t = convexTest(schema, modules);
    vi.useFakeTimers({ now: FILM - 15 * 60_000, toFake: ["Date"] });
    const { blockId } = await booked(t, { start: FILM });
    await t.mutation(internal.calendar.blocks.setStatus, { blockId, status: "moved", start: FILM + 3_600_000, end: FILM + 3_600_000 + 45 * 60_000 });
    expect((await t.action(internal.calendar.reminders.fire, { blockId, touch: "checkin", expectedStart: FILM })).reason).toMatch(/moved/);
    await t.mutation(internal.calendar.blocks.decline, { blockId });
    expect((await t.action(internal.calendar.reminders.fire, { blockId, touch: "checkin", expectedStart: FILM + 3_600_000 })).reason).toMatch(/dropped/);
  });

  it("refuses inside quiet hours and refuses a third touch", async () => {
    const t = convexTest(schema, modules);
    const night = atLocalHour(Date.UTC(2026, 8, 8, 12, 0), 23, TZ);
    vi.useFakeTimers({ now: night - 15 * 60_000, toFake: ["Date"] });
    const { blockId } = await booked(t, { start: night, quiet: { start: "22:00", end: "07:00" } });
    expect((await t.action(internal.calendar.reminders.fire, { blockId, touch: "checkin", expectedStart: night })).reason).toMatch(/quiet/);
    await t.mutation(internal.calendar.reminders.touched, { blockId, touch: "prep" });
    await t.mutation(internal.calendar.reminders.touched, { blockId, touch: "checkin" });
    vi.setSystemTime(atLocalHour(night, 12, TZ));
    const third = await t.action(internal.calendar.reminders.fire, { blockId, touch: "prep", expectedStart: night });
    expect(third.sent).toBe(false);
    expect(REMINDER.maxTouchesPerBlock).toBe(2);
  });

  it("reminders never spend the daily proactive cap", async () => {
    const t = convexTest(schema, modules);
    vi.useFakeTimers({ now: FILM - 15 * 60_000, toFake: ["Date"] });
    const { creatorId, blockId } = await booked(t, { start: FILM });
    await t.action(internal.calendar.reminders.fire, { blockId, touch: "checkin", expectedStart: FILM });
    expect(await t.query(internal.core.messages.proactiveSentToday, { creatorId, now: FILM })).toBe(0);
  });

  it("the post nudge fires only when she knows they filmed", async () => {
    const t = convexTest(schema, modules);
    const POST = atLocalHour(FILM, 19, TZ);
    vi.useFakeTimers({ now: POST - 10 * 60_000, toFake: ["Date"] });
    const { creatorId, blockId, ideaId } = await booked(t, { start: FILM });
    const postId = await t.mutation(internal.calendar.blocks.propose, { creatorId, kind: "post", start: POST, end: POST + 15 * 60_000, title: "post: the shoe rack list", ideaId });
    await t.mutation(internal.calendar.blocks.consent, { blockId: postId });
    const cold = await t.action(internal.calendar.reminders.fire, { blockId: postId, touch: "postnudge", expectedStart: POST });
    expect(cold.sent).toBe(false);
    expect(cold.reason).toMatch(/no sign they filmed/);
    await t.mutation(internal.calendar.reminders.touched, { blockId, touch: "yes", filmedAt: FILM + 60_000 });
    const warm = await t.action(internal.calendar.reminders.fire, { blockId: postId, touch: "postnudge", expectedStart: POST });
    expect(warm.sent, warm.reason).toBe(true);
  });

  it("never offers tomorrow when their selected calendar has no open window", async () => {
    const t = convexTest(schema, modules);
    const now = FILM - 900_000;
    vi.useFakeTimers({ now, toFake: ["Date"] });
    const { creatorId, blockId } = await booked(t, { start: FILM });
    const s = atLocalHour(FILM + 86_400_000, 0, TZ);
    const noon = s + 12 * 3_600_000;
    await t.run(ctx => ctx.db.patch(creatorId, { deviceCalendar: { status: "granted", at: now, busyAt: now,
      busy: [{ s, e: noon }, { s: noon, e: noon + 12 * 3_600_000 }] } }));
    const m = await t.query(internal.calendar.reminders.proposeMove, { blockId, now });
    expect(m?.tomorrow).toBeNull();
    expect(m?.today).toBeTruthy();
  });

  it("'push it' proposes a real gap today and tomorrow at the same hour", async () => {
    const t = convexTest(schema, modules);
    vi.useFakeTimers({ now: FILM - 15 * 60_000, toFake: ["Date"] });
    const { creatorId, blockId } = await booked(t, { start: FILM });
    await t.run((ctx) => ctx.db.insert("calendarEvents", { creatorId, calendarId: "c", externalId: "e", title: "dinner", start: atLocalHour(FILM, 17, TZ), end: atLocalHour(FILM, 19, TZ), allDay: false, recurring: false, class: "routine", classifiedBy: "code", status: "active", updatedAt: FILM, createdAt: FILM } as never));
    const m = (await t.query(internal.calendar.reminders.proposeMove, { blockId, now: FILM - 15 * 60_000 }))!;
    expect(m.today).not.toBeNull();
    expect(m.today!.start >= atLocalHour(FILM, 19, TZ) || m.today!.end <= atLocalHour(FILM, 17, TZ)).toBe(true);
    expect(m.today!.start).toBeGreaterThan(FILM - 15 * 60_000 + 29 * 60_000);
    expect(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hour12: false }).format(m.tomorrow!.start)).toBe("16");
  });
});

describe("the plan by text (the belt tools)", () => {
  it("move, drop and add work on their own blocks, refuse the past, and refuse another creator's ids", async () => {
    const t = convexTest(schema, modules);
    const NOW = atLocalHour(Date.UTC(2026, 8, 8, 12, 0), 10, TZ);
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    const a = await t.run((ctx) => seedCreator(ctx, "a", { timezone: TZ, channel: { paired: true } }));
    const b = await t.run((ctx) => seedCreator(ctx, "b", { timezone: TZ, channel: { paired: true } }));
    const blockId = await t.mutation(internal.calendar.blocks.propose, { creatorId: a, kind: "film", start: NOW + 6 * 3_600_000, end: NOW + 6 * 3_600_000 + 45 * 60_000, title: "film: x" });
    await t.mutation(internal.calendar.blocks.consent, { blockId });

    const moved = await t.action(internal.calendar.tools.write, { creatorId: a, op: "block_move", args: { blockId, whenLocal: "2026-09-10T18:30" } });
    expect(moved.ok, moved.reason).toBe(true);
    const after = await t.run((ctx) => ctx.db.get(blockId));
    expect(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit", hour12: false }).format(after!.start)).toBe("18:30");
    expect(after!.status).toBe("moved");

    expect((await t.action(internal.calendar.tools.write, { creatorId: a, op: "block_move", args: { blockId, whenLocal: "2026-09-01T18:30" } })).reason).toMatch(/past/);
    expect((await t.action(internal.calendar.tools.write, { creatorId: b, op: "block_move", args: { blockId, whenLocal: "2026-09-10T19:30" } })).reason).toMatch(/no such block/);

    const added = await t.action(internal.calendar.tools.write, { creatorId: a, op: "block_add", args: { kind: "edit", whenLocal: "2026-09-11T09:00", minutes: 30, title: "the rack cut" } });
    expect(added.ok).toBe(true);
    const rows = await t.query(internal.calendar.tools.weekRows, { creatorId: a, now: NOW });
    expect(rows.map((r) => r.kind).sort()).toEqual(["edit", "film"]);
    expect(rows.find((r) => r.kind === "edit")?.state).toBe("booked");

    const dropped = await t.action(internal.calendar.tools.write, { creatorId: a, op: "block_drop", args: { blockId } });
    expect(dropped.ok).toBe(true);
    expect((await t.run((ctx) => ctx.db.get(blockId)))?.status).toBe("deleted");
  });
});

import { daysLeftInWeek } from "../weekPlan";
import { draftWeek as draftWeekFn } from "../planning";
import { buildPostTimeModel as buildModelFn } from "../postTime";

describe("day one is a working day (2026-09-06)", () => {
  const WEDNESDAY_3PM = atLocalHour(Date.UTC(2026, 8, 9, 12, 0), 15, TZ);

  it("days left run from tomorrow through sunday; a sunday gets a whole week", () => {
    expect(daysLeftInWeek(WEDNESDAY_3PM, TZ)).toBe(4);
    expect(daysLeftInWeek(SUNDAY_6PM, TZ)).toBe(7);
  });

  it("a shorter horizon scales the slots and keeps every block inside it", () => {
    const model = buildModelFn([], TZ);
    const ideas = [1, 2, 3].map((i) => ({ ideaId: null, hook: `idea ${i}`, experiment: false }));
    const slots = draftWeekFn({ now: WEDNESDAY_3PM, timeZone: TZ, postsPerWeek: 3, filmDays: [], filmHour: null, editMinutes: 0, busy: [], model, ideas, days: 4 });
    expect(slots.length).toBe(2); // ceil(3 × 4 / 7)
    for (const s of slots) expect(s.post.at).toBeLessThan(WEDNESDAY_3PM + 5 * 86_400_000);
  });

  it("the first plan on a wednesday covers the rest of this week and says so; on a sunday it plans next week and the sunday cron then stays quiet", async () => {
    const t = convexTest(schema, modules);
    const wed = await creatorWithIdeas(t);
    const r = await t.action(internal.calendar.weekPlan.draft, { creatorId: wed, now: WEDNESDAY_3PM, horizon: "first" });
    expect(r.sent).toBe(true);
    const msg = (await t.run((ctx) => ctx.db.query("messages").collect())).find((m) => m.kind === "plan");
    expect(msg?.body.startsWith("The rest of this week")).toBe(true);
    const blocks = await t.run((ctx) => ctx.db.query("calendarBlocks").collect());
    const nextMonday = atLocalHour(Date.UTC(2026, 8, 14, 12, 0), 0, TZ);
    expect(blocks.every((b) => b.start < nextMonday), "nothing planned past sunday").toBe(true);
    const c = await t.run((ctx) => ctx.db.get(wed));
    expect(c?.firstWeek?.stepsDone).toContain("first_plan");

    const t2 = convexTest(schema, modules);
    const sun = await creatorWithIdeas(t2);
    const first = await t2.action(internal.calendar.weekPlan.draft, { creatorId: sun, now: SUNDAY_6PM - 4 * 3_600_000, horizon: "first" });
    expect(first.sent).toBe(true);
    const body = (await t2.run((ctx) => ctx.db.query("messages").collect())).find((m) => m.kind === "plan")?.body ?? "";
    expect(body.startsWith("Next week")).toBe(true);
    const cron = await t2.action(internal.calendar.weekPlan.draft, { creatorId: sun, now: SUNDAY_6PM });
    expect(cron.sent, "the sunday cron sees the week as planned").toBe(false);
  });
});

describe("every plan line carries its why (2026-09-07)", () => {
  it("a scout idea's fitWhy reaches the line when its version has no why", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await creatorWithIdeas(t);
    await t.run(async (ctx) => {
      for (const i of await ctx.db.query("ideas").collect()) await ctx.db.patch(i._id, { fitWhy: "rhymes with your piccadilly pan" });
    });
    const inp = await t.query(internal.calendar.weekPlan.inputsFor, { creatorId, now: SUNDAY_6PM });
    expect(inp?.ideas.every((i) => i.why === "rhymes with your piccadilly pan")).toBe(true);
    const r = await t.action(internal.calendar.weekPlan.draft, { creatorId, now: SUNDAY_6PM });
    expect(r.sent).toBe(true);
    const plan = (await t.run((ctx) => ctx.db.query("messages").collect())).find((m) => m.kind === "plan");
    expect(plan?.body).toMatch(/\(rhymes with your piccadilly pan\)/);
  });

  it("a why carrying a stat stays in the app, not the text (2026-10-02)", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await creatorWithIdeas(t);
    await t.run(async (ctx) => {
      for (const i of await ctx.db.query("ideas").collect()) await ctx.db.patch(i._id, { fitWhy: "your coffee walk hit 1.77x your normal" });
    });
    await t.action(internal.calendar.weekPlan.draft, { creatorId, now: SUNDAY_6PM });
    const plan = (await t.run((ctx) => ctx.db.query("messages").collect())).find((m) => m.kind === "plan");
    expect(plan?.body).not.toMatch(/1\.77x/);
    expect(plan?.body.split(/\n---\n/).length).toBeGreaterThan(1);
  });
});

describe("the plan answers their choice (2026-09-07)", () => {
  it("opens with the acknowledgement when one is given", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await creatorWithIdeas(t);
    const r = await t.action(internal.calendar.weekPlan.draft, { creatorId, now: SUNDAY_6PM, opener: "travel it is." });
    expect(r.sent).toBe(true);
    const plan = (await t.run((ctx) => ctx.db.query("messages").collect())).find((m) => m.kind === "plan");
    // Its own text, then the week (2026-10-02: one long text was too much to read).
    expect(plan?.body.startsWith("Travel it is.\n---\nNext week")).toBe(true);
  });
});

describe("where everything lives (2026-10-09)", () => {
  it("the first plan says the app has it, once; later weeks don't", async () => {
    const { composeWeek } = await import("../weekPlan");
    const { APP_LINE } = await import("../../onboarding/conversation");
    const slot = { film: { start: Date.UTC(2026, 9, 16, 17), end: Date.UTC(2026, 9, 16, 18) }, post: { at: Date.UTC(2026, 9, 16, 19) }, hook: "the shoe rack list" } as never;
    expect(composeWeek([slot], "UTC", true, "this week", undefined, true)).toContain(APP_LINE);
    expect(composeWeek([slot], "UTC", true, "next week")).not.toContain(APP_LINE);
  });
});

describe("one week per plan, even when two drafts race (2026-10-13)", () => {
  it("a second write for the same week writes nothing and says so", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await t.run((ctx) => seedCreator(ctx, "race", {}));
    const slot = { film: { start: SUNDAY_6PM + 86_400_000, end: SUNDAY_6PM + 90_000_000 }, post: { at: SUNDAY_6PM + 95_000_000 }, hook: "the shoe rack list" };
    const first = await t.mutation(internal.calendar.weekPlan.write, { creatorId, planKey: "wk", slots: [slot] });
    const second = await t.mutation(internal.calendar.weekPlan.write, { creatorId, planKey: "wk", slots: [slot] });
    expect(first.blockIds.length).toBeGreaterThan(0);
    expect(second).toEqual({ blockIds: [], duplicate: true });
    expect((await t.run((ctx) => ctx.db.query("calendarBlocks").collect())).length).toBe(first.blockIds.length);
  });
  it("the same first idea is never written twice", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await t.run((ctx) => seedCreator(ctx, "seed2", {}));
    const ideas = [{ hook: "Coffee walk fit check", why: "your best", evidencePostIds: [] }];
    await t.mutation(internal.calendar.firstIdeas.write, { creatorId, ideas, model: "m" });
    await t.mutation(internal.calendar.firstIdeas.write, { creatorId, ideas: [{ ...ideas[0], hook: "coffee walk fit check " }], model: "m" });
    expect(await t.run((ctx) => ctx.db.query("ideas").collect())).toHaveLength(1);
  });
});
