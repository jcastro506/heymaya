import { v } from "convex/values";

// Shared by starter, preferences and the validators on a generated idea.
// Keep this module independent of the handlers that import those validators.
export const camera = v.union(v.literal("hands"), v.literal("voice"), v.literal("face"));
export const minutes = v.union(v.literal(10), v.literal(30), v.literal(60));
export type Camera = typeof camera.type;
