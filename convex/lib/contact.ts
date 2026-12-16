import { v } from "convex/values";

// Only trusted code can attach one of these. Check the referenced row again before each delivery.
export const requestedContact = v.union(
  v.object({ routineId: v.string() }),
  v.object({ blockId: v.id("calendarBlocks"), start: v.number() }),
  v.object({ messageId: v.id("messages") }),
);
export const attentionPace = v.union(v.literal("asked"), v.literal("best"), v.literal("few"), v.literal("daily"));
