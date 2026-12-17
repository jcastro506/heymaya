import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../../schema";
import { internal } from "../../_generated/api";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { MESSAGE_DAYS } from "../../core/retention";

const phone = "+12025550127";
const chatId = "fixture-chat";
const now = Date.UTC(2026, 11, 18, 12);
const channel = { paired: true, kind: "imessage" as const, pairedAt: now - 500, chatId };
const dropped = { channelMessageId: "first", chatId, reason: "fixture provider failure", code: 2024 };
const fail = internal.imessage.linqEvents.failed;
const save = internal.core.imessage.linqPart;

async function start() {
  const t = convexTest(schema, modules);
  const creatorId = await t.run(ctx => seedCreator(ctx, "a", { phone, channel }));
  const messageId = await t.run(ctx => ctx.db.insert("messages", {
    creatorId, direction: "out", surface: "imessage", body: "the edit", ts: now, awaitingAnswer: true,
  }));
  const part = { messageId, phone, chatId, vendorId: dropped.channelMessageId };
  return { t, creatorId, messageId, part };
}

describe("Linq receipt ordering across account changes", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); });
  afterEach(() => vi.useRealTimers());

  it("matches the first part on a reaction and a failure, once, even while writing the rest", async () => {
    const { t, creatorId, messageId, part } = await start();
    for (const vendorId of ["first", "first", "second"]) await t.mutation(save, { ...part, vendorId });
    expect(await t.run(ctx => ctx.db.query("phoneReceipts").collect())).toHaveLength(2);
    const ref = internal.agent.converse.messageByTelegramId;
    expect(await t.query(ref, { creatorId, telegramMessageId: "first" })).toEqual({ ideaId: null });
    const other = await t.run(ctx => seedCreator(ctx, "b"));
    expect(await t.query(ref, { creatorId: other, telegramMessageId: "first" })).toBeNull();
    await t.mutation(fail, dropped);
    await t.mutation(internal.core.telegram.markDelivered, { messageId });
    expect(await t.mutation(internal.core.messages.beforePart, { messageId, phone, partial: true })).toBe("already handled");
    const message = await t.run(ctx => ctx.db.get(messageId));
    expect(message?.deliveredAt).toBeUndefined();
    expect(message?.deliveryError).toContain(dropped.reason);
    expect(message?.awaitingAnswer).toBe(false);
    expect((await t.run(ctx => ctx.db.get(creatorId)))?.contactEpoch).toBe(1);
    // A later RESUME clears the flag but keeps the higher epoch.
    await t.run(ctx => ctx.db.patch(creatorId, { channel }));
    await t.mutation(fail, dropped);
    expect((await t.run(ctx => ctx.db.get(creatorId)))?.channel.optedOutAt).toBeUndefined();
    const expired = await t.mutation(internal.core.retention.nightly, { now: now + (MESSAGE_DAYS + 1) * 86_400_000 });
    expect(expired.messages).toBe(1);
    expect(await t.run(ctx => ctx.db.query("phoneReceipts").collect())).toHaveLength(0);
  });

  it("handles an early signed event that outruns the provider's send response", async () => {
    const { t, part, messageId, creatorId } = await start();
    expect(await t.mutation(fail, dropped)).toEqual({ found: false });
    expect((await t.run(ctx => ctx.db.get(creatorId)))?.channel.optedOutAt).toBeUndefined();
    await t.mutation(save, part);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await t.run(ctx => ctx.db.get(messageId)))?.deliveryError).toContain(dropped.reason);
    expect((await t.run(ctx => ctx.db.get(creatorId)))?.channel.optedOutAt).toBeDefined();
  });

  it("keeps a stale receipt on its original row without touching a new pairing", async () => {
    const { t, part, creatorId, messageId } = await start();
    await t.run(ctx => ctx.db.patch(creatorId, { phone: undefined, channel: { paired: false }, contactEpoch: 1 }));
    const next = await t.run(ctx => seedCreator(ctx, "b", { phone, channel }));
    expect(await t.mutation(save, { ...part, health: "BAD" })).toBeNull();
    await t.mutation(internal.core.imessage.refusal, { messageId, phone });
    await t.mutation(fail, dropped);
    expect((await t.run(ctx => ctx.db.get(creatorId)))?.channel.optedOutAt).toBeUndefined();
    expect((await t.run(ctx => ctx.db.get(next)))?.channel).toEqual(channel);
    expect((await t.run(ctx => ctx.db.get(messageId)))?.deliveryError).toContain(dropped.reason);
  });

  it("ignores an inbound id, an unknown send in the same chat and a different chat", async () => {
    const { t, part, creatorId, messageId } = await start();
    const inbound = await t.run(ctx => ctx.db.insert("messages", {
      creatorId, direction: "in", surface: "imessage", body: "hello", ts: now, channelMessageId: "inbound",
    }));
    await t.mutation(save, part);
    for (const override of [{ channelMessageId: "inbound" }, { channelMessageId: "missing" }, { chatId: "wrong-chat" }]) {
      expect(await t.mutation(fail, { ...dropped, ...override })).toEqual({ found: false });
    }
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await t.run(ctx => ctx.db.get(creatorId)))?.channel).toEqual(channel);
    for (const id of [inbound, messageId]) expect((await t.run(ctx => ctx.db.get(id)))?.deliveryError).toBeUndefined();
  });
});
