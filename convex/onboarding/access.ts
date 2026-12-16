import type { QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";

export const ENROLLMENT_KEY = "beta:enrollment";
export const CAPACITY = 50;

export async function enrollment(ctx: QueryCtx): Promise<"off" | "open" | "closed"> {
  const row = await ctx.db.query("syncState").withIndex("by_key", q => q.eq("key", ENROLLMENT_KEY)).unique();
  if (!row || row.value === "off") return "off"; // legacy paid signup
  return row.value === "open" ? "open" : "closed";
}

// Keep existing subscriptions working if the operator closes new seats.
export async function needsInvite(ctx: QueryCtx, c: Doc<"creators"> | null) {
  if (c && ["trialing", "active", "comped"].includes(c.plan.status)) return false;
  return await enrollment(ctx) !== "off";
}
