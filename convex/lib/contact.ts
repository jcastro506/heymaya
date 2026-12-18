import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";

/** Whether the creator can reopen the current Messages conversation. The
 * actual destination is checked at tap time and never stored in the app. */
export function canReopen(c: Pick<Doc<"creators">, "plan" | "channel">) {
  return c.channel.paired && c.channel.kind === "imessage" && c.channel.optedOutAt === undefined &&
    c.plan.status !== "deleting" && c.plan.status !== "canceled";
}

// Only trusted code can attach one of these. Check the referenced row again before each delivery.
export const requestedContact = v.union(
  v.object({ routineId: v.string() }),
  v.object({ blockId: v.id("calendarBlocks"), start: v.number() }),
  v.object({ messageId: v.id("messages") }),
);
// A private post observation can wait for a retry. Re-read its current grant
// using the public post number and opaque revision, never a copy of the report.
export const postSource = v.object({ postId: v.string(), revision: v.string() });
export const attentionPace = v.union(v.literal("asked"), v.literal("best"), v.literal("few"), v.literal("daily"));
