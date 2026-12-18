/**
 * Account retention, §16.5. Each query starts at the oldest still-eligible
 * entry. Deleting or clearing its indexed field is the durable progress marker.
 * A continuation, a replay and tomorrow's sweep all resume the same way.
 */
import { getConvexSize, v, type Value } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internalMutation } from "../lib/functions";

export const MESSAGE_DAYS = 365;
export const CALENDAR_DAYS = 90;
export const OAUTH_STATE_HOURS = 24;
const DAY = 86_400_000;
const BUSY_DAYS = 3; // Same freshness boundary as calendar/device.deviceBusyOf.

// Keep the original result for callers. Counts reflect this transaction only.
type Counts = { messages: number; calendarEvents: number; oauthStates: number };
const queues = ["studies", "drafts", "guides", "busy", "calendar", "oauth", "personal", "messages"] as const;
type Queue = (typeof queues)[number];

// Every new kind needs an explicit retention decision. Style measurements
// come from the creator's own posts and can outlive the text conversation.
type Conversational = Exclude<Doc<"personalRecords">["kind"], "style">;
const kinds = {
  goal: true, preference: true, effort: true, decision: true, commitment: true,
  hesitation: true, origin: true, boundary: true, audience: true, proud: true,
} satisfies Record<Conversational, true>;

// Leave headroom for triggers re-reading messages and projecting creators into
// the schedule. Count nested receipts and media work as well as parent rows.
// Stop after a row, so even a single unusually large document makes progress.
class Batch {
  rows = 0;
  bytes = 0;
  files = new Set<Id<"_storage">>();

  get full() {
    return this.rows >= 200 || this.bytes >= 1_100_000 || this.files.size >= 32;
  }

  count(row: Value, weight = 1) {
    this.rows++;
    this.bytes += getConvexSize(row) * weight;
  }

  async removeFile(ctx: MutationCtx, id: Id<"_storage"> | undefined) {
    if (!id || this.files.has(id)) return;
    // A previous sweep or account deletion may already have removed it.
    // An actual storage error aborts this write, preserving the retry reference.
    if (await ctx.db.system.get(id)) await ctx.storage.delete(id);
    this.files.add(id);
  }
}

async function sweep(ctx: MutationCtx, queue: Queue, now: number, batch: Batch, counts: Counts): Promise<boolean> {
  const before = now - MESSAGE_DAYS * DAY;
  switch (queue) {
    case "studies": {
      // The scheduled mutation uses the real transaction clock. A supplied future
      // cutoff must never loop on an enrollment that cannot expire yet.
      const due = Math.min(now, Date.now());
      for await (const r of ctx.db.query("pilotUsage").withIndex("by_expiry", q => q.lte("expiresAt", due))) {
        batch.count(r);
        const owner = await ctx.db.get(r.creatorId);
        if (owner) batch.count(owner, 2);
        await ctx.runMutation(internal.account.usage.expire, { id: r._id });
        if (batch.full) return true;
      }
      break;
    }
    case "drafts": {
      for await (const m of ctx.db.query("messages").withIndex("by_draft_expiry",
        q => q.gt("draftExpiresAt", undefined).lte("draftExpiresAt", now))) {
        batch.count(m);
        await batch.removeFile(ctx, m.fileId);
        await ctx.db.patch(m._id, {
          fileId: undefined, fileUniqueId: undefined, draftWatch: undefined, draftExpiresAt: undefined,
          draftLease: undefined, draftIncomingUntil: undefined, draftIssue: undefined,
        });
        if (batch.full) return true;
      }
      break;
    }
    case "guides": {
      for await (const f of ctx.db.query("finishes").withIndex("by_expiry", q => q.gt("expiresAt", undefined).lte("expiresAt", now))) {
        batch.count(f);
        // Legacy guides point at the message's file. The message owns its lifetime.
        await ctx.db.delete(f._id);
        if (batch.full) return true;
      }
      break;
    }
    case "busy": {
      for await (const c of ctx.db.query("creators").withIndex("by_device_busy_at",
        q => q.gt("deviceCalendar.busyAt", undefined).lt("deviceCalendar.busyAt", now - BUSY_DAYS * DAY))) {
        batch.count(c, 2);
        // Drop stale availability only. The calendar choice and grant remain valid.
        if (c.deviceCalendar) await ctx.db.patch(c._id, { deviceCalendar: {
          ...c.deviceCalendar, busy: undefined, busyAt: undefined,
        } });
        if (batch.full) return true;
      }
      break;
    }
    case "calendar": {
      for await (const e of ctx.db.query("calendarEvents").withIndex("by_start", q => q.lt("start", now - CALENDAR_DAYS * DAY))) {
        batch.count(e);
        await ctx.db.delete(e._id);
        counts.calendarEvents++;
        if (batch.full) return true;
      }
      break;
    }
    case "oauth": {
      for await (const s of ctx.db.query("oauthStates").withIndex("by_expiry",
        q => q.lt("expiresAt", now - OAUTH_STATE_HOURS * 3_600_000))) {
        batch.count(s);
        await ctx.db.delete(s._id);
        counts.oauthStates++;
        if (batch.full) return true;
      }
      break;
    }
    case "personal": {
      for (const kind of Object.keys(kinds) as Conversational[]) {
        for await (const r of ctx.db.query("personalRecords").withIndex("by_kind_at",
          q => q.eq("kind", kind).lt("at", before))) {
          batch.count(r);
          await ctx.db.delete(r._id);
          if (batch.full) return true;
        }
      }
      break;
    }
    case "messages": {
      for await (const m of ctx.db.query("messages").withIndex("by_message_time", q => q.lt("ts", before))) {
        batch.count(m);
        // Keep the parent and its media until every bubble receipt is gone.
        // A very large conversation can pause even in the middle of one reply.
        for await (const part of ctx.db.query("phoneReceipts").withIndex("by_message", q => q.eq("messageId", m._id))) {
          batch.count(part);
          await ctx.db.delete(part._id);
          if (batch.full) return true;
        }
        await batch.removeFile(ctx, m.fileId);
        // Generated frames are owned by the idea and can outlive its message.
        await ctx.db.delete(m._id);
        counts.messages++;
        if (batch.full) return true;
      }
      break;
    }
  }
  return false;
}

export const nightly = internalMutation({
  args: { now: v.optional(v.number()), queue: v.optional(v.union(...queues.map(q => v.literal(q)))) },
  handler: async (ctx, a): Promise<Counts> => {
    const now = a.now ?? Date.now();
    const batch = new Batch();
    const counts = { messages: 0, calendarEvents: 0, oauthStates: 0 };
    // At most one successor per unfinished queue. Only the first pass touches
    // all categories. Later pages never start a new full sweep or move the clock.
    for (const queue of a.queue ? [a.queue] : queues) {
      if (batch.full || await sweep(ctx, queue, now, batch, counts)) {
        await ctx.scheduler.runAfter(0, internal.core.retention.nightly, { now, queue });
      }
    }
    return counts;
  },
});
