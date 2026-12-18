import type { QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";

export const ENROLLMENT_KEY = "beta:enrollment";
export const CAPACITY = 50;

export async function enrollment(ctx: QueryCtx): Promise<"off" | "open" | "closed"> {
  const row = await ctx.db.query("syncState").withIndex("by_key", q => q.eq("key", ENROLLMENT_KEY)).unique();
  // First deploy on the shared test site must never expose a purchase or
  // create a complimentary account just because the enrollment row is new.
  // Existing plans are handled separately by needsInvite.
  if (!row) return process.env.ENVIRONMENT_NAME === "staging" ? "closed" : "off";
  if (row.value === "off") return "off"; // explicitly selected legacy signup
  return row.value === "open" ? "open" : "closed";
}

// Keep existing subscriptions working if the operator closes new seats.
export async function needsInvite(ctx: QueryCtx, c: Doc<"creators"> | null) {
  if (c && ["trialing", "active", "comped"].includes(c.plan.status)) return false;
  return await enrollment(ctx) !== "off";
}
