/**
 * Retention while the account exists (plan §16.5): messages twelve months, calendar
 * fields ninety days rolling, expired oauth state tokens a day. Own-post reads and
 * public content stay. Nightly, bounded per run so a big backlog drains over nights
 * rather than blowing a mutation's limits.
 */

import { v } from "convex/values";
import { internalMutation } from "../lib/functions";
import type { Doc } from "../_generated/dataModel";

export const MESSAGE_DAYS = 365;
export const CALENDAR_DAYS = 90;
export const OAUTH_STATE_HOURS = 24;
const BATCH = 500;

export const nightly = internalMutation({
  args: { now: v.optional(v.number()) },
  handler: async (ctx, a): Promise<{ messages: number; calendarEvents: number; oauthStates: number }> => {
    const now = a.now ?? Date.now();
    let messages = 0, calendarEvents = 0, oauthStates = 0;
    // Incoming videos and watch cards have a much shorter life than the text conversation.
    const expired = await ctx.db.query("messages").withIndex("by_draft_expiry",q=>q.gt("draftExpiresAt",0).lte("draftExpiresAt",now)).take(BATCH);
    for (const m of expired) {
      if (m.fileId && await ctx.db.system.get(m.fileId)) await ctx.storage.delete(m.fileId);
      await ctx.db.patch(m._id, {fileId:undefined, fileUniqueId:undefined, draftWatch:undefined, draftExpiresAt:undefined, draftLease:undefined, draftIncomingUntil:undefined, draftIssue:undefined});
    }
    const finishes = await ctx.db.query("finishes").withIndex("by_expiry",q=>q.gt("expiresAt",0).lte("expiresAt",now)).take(BATCH);
    for (const f of finishes) await ctx.db.delete(f._id);
    const oldMessages = (await ctx.db.query("messages").withIndex("by_message_time", q => q.lt("ts", now - MESSAGE_DAYS * 86_400_000)).take(BATCH)) as Doc<"messages">[];
    for (const m of oldMessages) {
      if (m.fileId) await ctx.storage.delete(m.fileId).catch(() => undefined);
      for (const part of await ctx.db.query("phoneReceipts").withIndex("by_message", q => q.eq("messageId", m._id)).collect()) {
        await ctx.db.delete(part._id);
      }
      await ctx.db.delete(m._id);
      messages++;
    }
    // Conversation-derived records must not become a second, permanent copy of expired chat.
    const oldPersonal = await ctx.db.query("personalRecords").filter((q) => q.and(q.lt(q.field("at"), now - MESSAGE_DAYS * 86_400_000), q.neq(q.field("kind"), "style"))).take(BATCH);
    for (const record of oldPersonal) await ctx.db.delete(record._id);
    // Calendar rows are kept ninety days past their start; a rolling window, never the whole calendar.
    const oldEvents = (await ctx.db.query("calendarEvents").filter((q) => q.lt(q.field("start"), now - CALENDAR_DAYS * 86_400_000)).take(BATCH)) as Doc<"calendarEvents">[];
    for (const e of oldEvents) {
      await ctx.db.delete(e._id);
      calendarEvents++;
    }
    const oldStates = (await ctx.db.query("oauthStates").filter((q) => q.lt(q.field("expiresAt"), now - OAUTH_STATE_HOURS * 3_600_000)).take(BATCH)) as Doc<"oauthStates">[];
    for (const s of oldStates) {
      await ctx.db.delete(s._id);
      oauthStates++;
    }
    return { messages, calendarEvents, oauthStates };
  },
});
