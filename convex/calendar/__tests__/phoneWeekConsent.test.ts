import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../_generated/api";
import { check, cleanup, DAY, HOUR, newWorld } from "../../../tests/beta/journeys/world";

afterEach(cleanup);

async function setup() {
  const w = newWorld();
  await w.t.mutation(internal.onboarding.beta.configure, { mode: "open" });
  const c = await w.create(1);
  await w.admit(c);
  await c.app.mutation(api.onboarding.starter.create, {
    format: "routine",
    camera: "hands",
    subject: "folding napkins",
    minutes: 10,
  });
  await w.pairByText(c);
  await w.settle();
  vi.setSystemTime(Date.now() + DAY);
  const planKey = "week:2026-10-19";
  const creatorId = c.creatorId;
  const write = async () => {
    const slots = [1, 3].map((day) => {
      const when = Date.now() + day * DAY;
      return {
        film: { start: when, end: when + HOUR },
        edit: { start: when + HOUR, end: when + 2 * HOUR },
        post: { at: when + 3 * HOUR },
        hook: "napkin fold " + day,
      };
    });
    const result = await w.t.mutation(internal.calendar.weekPlan.write, { creatorId, planKey, slots });
    expect(result.blockIds).toHaveLength(6);
    return result.blockIds;
  };
  const ids = await write();
  const reply = await w.t.mutation(internal.core.messages.send, {
    creatorId,
    surface: "imessage",
    kind: "plan",
    dedupeKey: "plan:" + planKey,
    proactive: false,
    body: "Tomorrow and Friday. Shall I book both shoots, edits and posts?",
    buttons: [
      { id: "plan:" + planKey + ":book", label: "book it" },
      { id: "plan:" + planKey + ":skip", label: "not this week" },
    ],
    awaitingAnswer: true,
  });
  check(reply.messageId, "missing weekly menu");
  const promptId = reply.messageId;
  await w.t.mutation(internal.core.jobs.kick, { kind: "deliver_message" });
  await w.settle();
  check((await w.t.run((ctx) => ctx.db.get(promptId)))?.deliveredAt, "unshown week");
  const post = async (id: string, text: string) => {
    vi.setSystemTime(Date.now() + 2_000);
    expect(await w.incoming(c, id, text)).toBe(200);
    const source = (await w.history(c)).find((m) => m.channelMessageId === id);
    check(source, "missing signed decision");
    return source._id;
  };
  const rows = () =>
    w.t.run((ctx) =>
      ctx.db
        .query("calendarBlocks")
        .withIndex("by_creator", (q) => q.eq("creatorId", creatorId))
        .collect(),
    );
  const drain = async () => {
    await w.settle();
    // The fake clock also ran the week's scheduled reminders. Run the delivery
    // drain a minute cron would trigger for any resulting rows.
    await w.t.mutation(internal.core.jobs.kick, { kind: "deliver_message" });
    await w.settle();
    const { queue } = await w.audit();
    expect(queue.every((j) => j.status === "succeeded")).toBe(true);
    expect(w.blocked).toEqual([]);
  };
  return { w, c, creatorId, planKey, ids, post, write, rows, drain, promptId };
}

describe("one phone choice for an entire week", () => {
  it("books every displayed block together, never sending files to an old Telegram channel", async () => {
    const { w, c, creatorId, post, rows, drain } = await setup();
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "test-only");
    vi.stubEnv("TELEGRAM_BOT_USERNAME", "test-only");
    await w.t.run((ctx) => ctx.db.patch(creatorId, { telegramChatId: "test-legacy-chat" }));
    expect(await w.t.query(internal.calendar.weekPlan.chatFor, { creatorId })).toBeNull();
    const picked = await post("book", "book it");
    await post("book", "book it");
    await drain();
    const booked = await rows();
    expect(booked).toHaveLength(6);
    expect(booked.every((b) => b.consentAt !== undefined && !b.externalEventId)).toBe(true);
    expect(new Set(booked.map((b) => b.consentAt)).size).toBe(1);
    const history = await w.history(c);
    expect(history.filter((m) => m.dedupeKey === "btn:" + picked)).toHaveLength(1);
  }, 25_000);

  it("does not mistake ok for a whole week, then accepts the explicit skip option", async () => {
    const { post, rows, drain } = await setup();
    await post("unclear", "ok");
    await drain();
    expect((await rows()).every((b) => b.status === "proposed" && !b.consentAt)).toBe(true);
    await post("skip", "2");
    await drain();
    expect((await rows()).every((b) => b.status === "deleted" && !b.consentAt)).toBe(true);
  }, 25_000);

  it("rejects a newer correction even at the point of consent", async () => {
    const { w, creatorId, post, planKey, rows, drain } = await setup();
    const messageId = await post("pending", "1");
    await post("changed", "actually no");
    const result = await w.t.mutation(internal.calendar.weekPlan.phoneDecision, {
      creatorId,
      planKey,
      messageId,
      choice: "book",
    });
    expect(result).toEqual({ ok: false, reason: "phone choice no longer current" });
    await drain();
    expect((await rows()).every((b) => !b.consentAt && b.status === "proposed")).toBe(true);
  }, 25_000);

  it("does not revive a failed original plan through an otherwise valid follow-up menu", async () => {
    const { w, creatorId, post, planKey, rows, promptId, drain } = await setup();
    await post("question", "ok");
    await drain();
    const messageId = await post("after-clarify", "book it");
    await w.t.run((ctx) => ctx.db.patch(promptId, { failedReceiptAt: Date.now() }));
    const result = await w.t.mutation(internal.calendar.weekPlan.phoneDecision, {
      creatorId,
      planKey,
      messageId,
      choice: "book",
    });
    expect(result).toEqual({ ok: false, reason: "phone choice no longer current" });
    await drain();
    expect((await rows()).every((b) => !b.consentAt && b.status === "proposed")).toBe(true);
  }, 25_000);

  it.each(["book", "skip"] as const)(
    "never applies %s to a partial or revised plan",
    async (choice) => {
      const { w, c, ids, post, rows, drain } = await setup();
      const selected = await post("pending", choice === "book" ? "1" : "2");
      await w.t.run((ctx) => ctx.db.patch(ids[1], choice === "book" ? { status: "deleted", rev: 1 } : { rev: 1 }));
      const before = await rows();
      await drain();
      expect(await rows()).toEqual(before);
      const answer = (await w.history(c)).find((m) => m.dedupeKey === "btn:" + selected);
      expect(answer?.body).toMatch(/plan changed/i);
    },
    25_000,
  );

  it("does not let another account, a different choice or a replacement with the same date use the old tap", async () => {
    const { w, creatorId, planKey, post, write, rows, drain } = await setup();
    const messageId = await post("book", "book it");
    const other = await w.create(2);
    for (const args of [
      { creatorId: other.creatorId, planKey, choice: "book" as const },
      { creatorId, planKey: "week:2026-10-26", choice: "book" as const },
      { creatorId, planKey, choice: "skip" as const },
    ])
      expect(await w.t.mutation(internal.calendar.weekPlan.phoneDecision, { ...args, messageId })).toMatchObject({
        ok: false,
      });
    await w.t.mutation(internal.calendar.weekPlan.skip, { creatorId, planKey });
    vi.setSystemTime(Date.now() + 10_000);
    await write();
    const result = await w.t.mutation(internal.calendar.weekPlan.phoneDecision, {
      creatorId,
      planKey,
      messageId,
      choice: "book",
    });
    expect(result).toEqual({ ok: false, reason: "phone plan changed" });
    await drain();
    const blocks = await rows();
    expect(blocks).toHaveLength(12);
    expect(blocks.every((b) => !b.consentAt)).toBe(true);
  }, 25_000);
});
