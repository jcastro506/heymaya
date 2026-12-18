/**
 * The work behind Linq's webhook (X1), scheduled so the webhook answers inside Linq's 10 s. Each is
 * idempotent: an at-least-once redelivery changes nothing the first delivery didn't.
 */
import { v } from "convex/values";
import { internal } from "../_generated/api";
import { safeReasons } from "../integrations/linq/client";
import { pauseCreator } from "../core/paused";
import { internalMutation } from "../lib/functions";
import type { Doc } from "../_generated/dataModel";

/** Linq's chat health rides on every chat event; the rail reads the newest. */
export const healthByChat = internalMutation({
  args: { chatId: v.string(), health: v.string() },
  handler: async (ctx, a): Promise<{ found: boolean }> => {
    const c = (await ctx.db.query("creators").withIndex("by_chat", (q) => q.eq("channel.chatId", a.chatId)).first()) as Doc<"creators"> | null;
    if (!c) return { found: false };
    if (c.channel.health !== a.health) await ctx.db.patch(c._id, { channel: { ...c.channel, health: a.health, healthAt: Date.now() } });
    return { found: true };
  },
});

/** A failure belongs to one accepted bubble. A chat alone cannot identify
 * who owned a phone at send time. Never revoke a newer grant on a replay. */
export const failed = internalMutation({
  args: {
    channelMessageId: v.string(), reason: v.string(), code: v.optional(v.number()),
    chatId: v.optional(v.string()), attempt: v.optional(v.number()),
  },
  handler: async (ctx, a): Promise<{ found: boolean }> => {
    if (!a.channelMessageId) return { found: false };
    const part = await ctx.db.query("phoneReceipts").withIndex("by_vendor", q => q.eq("vendorId", a.channelMessageId)).unique();
    const row = part ? await ctx.db.get(part.messageId) :
      await ctx.db.query("messages").withIndex("by_channel_message", q => q.eq("channelMessageId", a.channelMessageId)).first();
    if (!row) {
      // A signed callback may outrun the HTTP response and its first write.
      const attempt = a.attempt ?? 0;
      const delay = [200, 1_000, 5_000, 30_000][attempt];
      if (!part && delay) await ctx.scheduler.runAfter(delay, internal.imessage.linqEvents.failed, { ...a, attempt: attempt + 1 });
      return { found: false };
    }
    if (row.direction !== "out" || (part && part.creatorId !== row.creatorId)) return { found: false };
    const c = await ctx.db.get(row.creatorId);
    if (!c || c.plan.status === "deleting") return { found: false };
    // Before individual receipts existed, only the last message id was kept.
    const chat = part?.chatId ?? c.channel.chatId;
    if ((!part && (row.surface !== "imessage" || !chat || !a.chatId)) ||
      (a.chatId && a.chatId !== chat)) return { found: false };
    if (row.failedReceiptAt === undefined) {
      await ctx.db.patch(row._id, {
        deliveredAt: undefined, deliveryError: "not delivered: " + a.reason.slice(0, 300),
        failedReceiptAt: Date.now(), awaitingAnswer: false,
      });
    }
    if ((a.code === 2024 || a.code === 2026) && c.channel.paired && c.channel.kind === "imessage"
      && c.channel.chatId === chat && (row.contactEpoch ?? 0) === (c.contactEpoch ?? 0)
      && row.ts >= (c.channel.pairedAt ?? 0)) {
      await pauseCreator(ctx, c, true);
    }
    return { found: true };
  },
});

/**
 * A line's status or reputation changed. Kept for the rail (syncState `linq:line:<number>`), and a
 * turn for the worse is a failing `vendorHealth` row, which the hourly operator alert already reports
 * (core/alerts.ts, customer-chat guard included). Linq: page on FLAGGED, slow on AT_RISK/CRITICAL.
 */
export const line = internalMutation({
  args: {
    phoneNumber: v.string(), status: v.optional(v.string()), reputation: v.optional(v.string()),
    previousStatus: v.optional(v.string()), previousReputation: v.optional(v.string()),
    watch: v.optional(v.boolean()), reasons: v.optional(v.array(v.string())),
  },
  handler: async (ctx, a): Promise<{ bad: boolean }> => {
    const key = `linq:line:${a.phoneNumber}`;
    const row = await ctx.db.query("syncState").withIndex("by_key", (q) => q.eq("key", key)).unique();
    // As in core/imessage.recordLine, a partial update cannot clear the other signal.
    const prev = row ? JSON.parse(row.value) as {
      status: string | null; reputation: string | null; watch?: boolean; reasons?: string[];
    } : { status: null, reputation: null };
    const next = {
      status: a.status ?? prev.status,
      reputation: a.reputation ?? prev.reputation,
      watch: (a.reputation ? a.watch : prev.watch) === true,
      reasons: safeReasons(a.reputation ? a.reasons : prev.reasons),
    };
    const value = JSON.stringify(next);
    const now = Date.now();
    if (row) await ctx.db.patch(row._id, { value, updatedAt: now });
    else await ctx.db.insert("syncState", { key, value, updatedAt: now });
    const bad = next.status === "FLAGGED" || next.reputation === "CRITICAL" || next.reputation === "AT_RISK";
    const was = { status: a.previousStatus ?? prev.status, reputation: a.previousReputation ?? prev.reputation };
    await ctx.db.insert("vendorHealth", { vendor: "linq", check: `line ${a.phoneNumber}`, ok: !bad, detail: { ...next, was }, at: now });
    return { bad };
  },
});
