import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../../schema";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { api, internal } from "../../_generated/api";
import type { Doc } from "../../_generated/dataModel";
import { dayKeyInZone } from "../cadence";
import { paceHold, type AttentionPace } from "../attention";

const H = 3_600_000, D = 24 * H;
const NOW = Date.UTC(2026, 9, 25, 16, 15); // cross the fall clock change
const phone = "+15550100101";
const { messages, routines, imessage, attention, telegram } = internal.core;
const pilot = { slot: 1, joinedAt: NOW - 4 * D, adultConfirmedAt: NOW - 4 * D };

async function setup(timezone = "America/New_York", overrides: Record<string, unknown> = {}) {
  const t = convexTest(schema, modules);
  const creatorId = await t.run(ctx => seedCreator(ctx, "maker", {
    beta: pilot, plan: { status: "comped", tier: "partner", founding: false }, timezone, phone,
    channel: { paired: true, pairedAt: NOW - 4 * D, kind: "imessage" }, ...overrides,
  }));
  const me = t.withIdentity({ subject: "u_maker" });
  const send = (kind: string, dedupeKey: string, ts = NOW, request?: Doc<"messages">["request"]) =>
    t.mutation(messages.send, { creatorId, body: "A concrete finding.", proactive: true, surface: "telegram", kind, ts, dedupeKey, request });
  const inbound = (text: string, ts = NOW + H, kind = "inbound") =>
    t.mutation(imessage.receiveInbound, { creatorId, body: text, kind, channelMessageId: kind + ":" + ts, ts });
  return { t, creatorId, me, send, inbound };
}

describe("one attention decision on every surface", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => { vi.useRealTimers(); });

  it("shares pace between phones and chat, keeps pauses and rejects invalid times", async () => {
    const { t, me, creatorId, inbound, send } = await setup();
    const other = await t.run(ctx => seedCreator(ctx, "other"));
    expect((await me.query(api.ui.settings, {}))?.attentionPace).toBe("few");
    expect((await me.mutation(api.ui.updateSettings, { pace: "asked" })).ok).toBe(true);
    for (const kind of ["plan", "review", "trend", "post_read", "scout", "comment", "partnership", "reactivation", "status", "reminder", "routine", "cover"]) {
      expect((await send(kind, kind)).sent, kind).toBe(false);
    }
    expect(await t.run(ctx => ctx.db.query("messages").collect())).toHaveLength(0);
    for (const patch of [{ quietHours: { start: "8", end: "21:00" } }, { quietHours: { start: "08:00", end: "08:00" } }, { timezone: "bad/zone" }]) {
      expect((await me.mutation(api.ui.updateSettings, patch)).ok).toBe(false);
    }
    expect((await me.mutation(api.ui.updateSettings, { paused: true })).ok).toBe(true);
    const sourceMessageId = (await inbound("One a day works", NOW - H)).messageId!;
    expect((await t.mutation(routines.setPace, { creatorId: other, pace: "daily", sourceMessageId })).ok).toBe(false);
    expect((await t.mutation(routines.setPace, { creatorId, pace: "daily", sourceMessageId })).ok).toBe(true);
    expect(await me.query(api.ui.settings, {})).toMatchObject({ attentionPace: "daily", paused: true });
    expect((await send("scout", "during")).sent).toBe(false);
    expect((await me.mutation(api.ui.updateSettings, { paused: false })).ok).toBe(true);
    expect((await send("scout", "after")).sent).toBe(true);
    expect((await t.run(ctx => ctx.db.get(other)))?.attentionPace).toBeUndefined();
  });

  it("requires actual requests, even when a scheduled plan calls itself a reminder", async () => {
    const { t, creatorId, send, me, inbound } = await setup();
    await me.mutation(api.ui.updateSettings, { pace: "asked" });
    expect((await send("plan", "sunday")).sent).toBe(false);
    const messageId = (await inbound("Plan my week", NOW - 10_000)).messageId!;
    expect((await send("plan", "requested", NOW, { messageId })).sent).toBe(true);
    expect((await send("scout", "sneaky", NOW, { messageId })).sent).toBe(false);
    expect((await send("reminder", "reminder")).sent).toBe(false);
    const blockId = await t.mutation(internal.calendar.blocks.propose, { creatorId, kind: "film", start: NOW + H, end: NOW + 2 * H, title: "Desk" });
    const req = { blockId, start: NOW + H };
    expect((await send("reminder", "r1", NOW, req)).sent).toBe(false);
    await t.mutation(internal.calendar.blocks.consent, { blockId });
    const reminder = await send("reminder", "r2", NOW, req);
    expect(reminder.sent).toBe(true);
    await t.run(ctx => ctx.db.patch(blockId, { status: "deleted" }));
    expect(await t.mutation(messages.beforePart, { messageId: reminder.messageId!, partial: false, phone })).toMatch(/booking/);
    const routine = await t.mutation(routines.add, { creatorId, what: "Two ideas", hour: 12, days: "daily" });
    await t.mutation(routines.claim, { creatorId, now: NOW });
    const scheduled = await send("routine", "pick", NOW, { routineId: routine.id! });
    expect(scheduled.sent).toBe(true);
    await t.mutation(routines.stop, { creatorId, id: routine.id! });
    expect(await t.mutation(messages.beforePart, { messageId: scheduled.messageId!, partial: false, phone })).toMatch(/routine/);
    expect((await t.run(ctx => ctx.db.get(creatorId)))?.attentionStarts).toBeUndefined();
  });

  it("reserves one start under contention, rechecks before dispatch and releases a held slot", async () => {
    const { t, me, send, creatorId } = await setup();
    const batch = await Promise.all([send("trend", "a"), send("scout", "b"), send("comment", "c")]);
    expect(batch.filter(x => x.sent)).toHaveLength(1);
    const messageId = batch.find(x => x.sent)!.messageId!;
    expect(await t.mutation(messages.beforePart, { messageId, partial: false, phone })).toBeNull();
    await me.mutation(api.ui.updateSettings, { pace: "asked" });
    expect(await t.mutation(messages.beforePart, { messageId, partial: false, phone })).toMatch(/ask/);
    expect(await t.run(ctx => ctx.db.get(messageId))).toMatchObject({ withdrawnAt: NOW, awaitingAnswer: false });
    await me.mutation(api.ui.updateSettings, { pace: "best" });
    expect((await send("comment", "again")).sent).toBe(true);
    expect((await t.run(ctx => ctx.db.get(creatorId)))?.attentionStarts).toHaveLength(1);
  });

  it("a weekly review cannot use an ordinary reservation to bypass evidence checks", async () => {
    const { t, send } = await setup();
    const claim = await send("review", "stale-review");
    expect(claim.sent).toBe(true);
    const messageId = claim.messageId!;
    expect(await t.mutation(messages.beforePart, { messageId, partial: false, phone })).toBe("weekly evidence changed");
    expect(await t.run(ctx => ctx.db.get(messageId))).toMatchObject({ withdrawnAt: NOW, awaitingAnswer: false });
    expect((await send("scout", "after-review-hold")).sent).toBe(true);
  });

  it("respects STOP through attachments, reactions, re-pair, retries, ordinary questions and explicit resume", async () => {
    const { t, me, creatorId, send, inbound } = await setup();
    const queued = await send("scout", "queued");
    expect(queued.sent).toBe(true);
    const old = (await inbound("RESUME", NOW - H)).messageId!;
    expect((await inbound("STOP", NOW, "optout")).firstOptOut).toBe(true);
    for (const kind of ["reaction", "file", "inbound"]) await inbound("what do you think?", NOW + H, kind);
    await t.mutation(imessage.recordChat, { phone, theyWrote: true, health: "HEALTHY" });
    expect((await t.mutation(internal.core.pairing.claimPairingByPhone, { phone })).paired).toBe(true);
    expect((await me.query(api.ui.settings, {}))?.optedOut).toBe(true);
    expect((await me.mutation(api.ui.updateSettings, { paused: false })).ok).toBe(false);
    expect((await t.mutation(internal.agent.commands.apply, { creatorId, command: "resume", sourceMessageId: old })).resumed).toBeUndefined();
    expect((await send("review", "after", NOW + 10 * D)).sent).toBe(false);
    const direct = await t.mutation(messages.send, { creatorId, body: "Keep the first shot.", surface: "imessage", kind: "reply", dedupeKey: "reply" });
    expect(direct.sent).toBe(true);
    const resume = (await inbound("RESUME", NOW + 2 * H)).messageId!;
    const r = await t.mutation(internal.agent.commands.apply, { creatorId, command: "resume", sourceMessageId: resume });
    expect(r.resumed).toBe(true);
    expect((await me.query(api.ui.settings, {}))?.paused).toBe(false);
    const id = queued.messageId!;
    expect(await t.mutation(messages.beforePart, { messageId: id, phone, partial: false })).toMatch(/permission/);
    expect(await t.query(telegram.deliveryTarget, { messageId: id })).toMatchObject({ alreadyDelivered: true });
    expect((await t.run(ctx => ctx.db.get(id)))?.deliveredAt).toBeUndefined();
  });

  it("defers ideas while filming, at night even in a live conversation, and while the operator holds outreach", async () => {
    const { t, me, creatorId, send, inbound } = await setup();
    const { ideaId } = await me.mutation(api.ui.project, { title: "Cutting a video", stage: "editing" });
    expect(await t.query(messages.startHeld, { creatorId, kind: "scout", now: NOW })).toMatch(/finish/);
    expect((await send("plan", "p")).held).toMatch(/finish/);
    expect((await send("for_you", "f")).sent).toBe(false);
    await me.mutation(api.ui.project, { ideaId, stage: "parked" });
    expect(await t.query(messages.startHeld, { creatorId, kind: "scout", now: NOW })).toBeNull();
    await t.mutation(attention.setPilotOutreach, { enabled: false });
    expect((await send("review", "op")).held).toMatch(/disabled/);
    await t.mutation(attention.setPilotOutreach, { enabled: true });
    await inbound("Help", NOW + 11 * H - 5_000);
    expect((await send("scout", "night", NOW + 11 * H)).held).toMatch(/quiet/);
    expect((await t.run(ctx => ctx.db.get(creatorId)))?.attentionStarts).toBeUndefined();
  });

  it("goes silent after two unanswered starts, even beyond retention, until genuine participation", async () => {
    const { t, creatorId, send, inbound } = await setup();
    expect((await send("post_read", "a")).sent).toBe(true);
    expect((await send("review", "b", NOW + 2 * D)).sent).toBe(false);
    expect((await send("review", "c", NOW + 3 * D)).sent).toBe(true);
    await inbound("👍", NOW + 4 * D, "reaction");
    await t.run(async ctx => {
      for (const m of await ctx.db.query("messages").collect()) if (m.direction === "out") await ctx.db.delete(m._id);
    });
    expect((await send("scout", "d", NOW + 400 * D)).held).toMatch(/two unanswered/);
    await inbound("I want to try again", NOW + 401 * D);
    expect((await send("scout", "e", NOW + 402 * D)).sent).toBe(true);
    expect((await t.run(ctx => ctx.db.get(creatorId)))?.attentionStarts).toHaveLength(3);
  });

  it("keeps the 28-day upper bounds across daylight saving, 24-hour time zones and rapid retries", () => {
    for (const timezone of ["America/New_York", "America/Los_Angeles", "Europe/London", "Asia/Kathmandu", "Pacific/Kiritimati"]) {
      for (const pace of ["asked", "best", "few", "daily"] as AttentionPace[]) {
        const starts: number[] = [];
        for (let hour = 0; hour < 28 * 24; hour++) {
          const now = NOW + H * hour;
          const held = paceHold({ pace, timezone, now, starts, lastIn: now - 1 });
          if (held) continue;
          expect(starts.filter(t => t > now - 7 * D).length + 1).toBeLessThanOrEqual({ asked: 0, best: 1, few: 3, daily: 9 }[pace]);
          if (starts.length) expect(now - starts.at(-1)!).toBeGreaterThanOrEqual(({ asked: 0, best: 168, few: 48, daily: 20 })[pace] * H);
          if (pace === "daily") expect(starts.some(t => dayKeyInZone(t, timezone) === dayKeyInZone(now, timezone))).toBe(false);
          starts.push(now);
          expect(paceHold({ pace, timezone, now, starts, lastIn: now - 1 })).toBeTruthy();
        }
        if (pace !== "asked") expect(starts.length).toBeGreaterThanOrEqual(4);
      }
    }
  });
});
