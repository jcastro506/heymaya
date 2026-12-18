/**
 * A valid `creators` row for tests. Every ported test seeds through this so a schema
 * change is one edit, not thirty. Overrides win.
 */
import type { WithoutSystemFields } from "convex/server";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import type { MutationCtx } from "../../convex/_generated/server";
import { syncSchedule } from "../../convex/lib/scheduleRow";

type InsertCtx = Pick<MutationCtx, "db">;

export function creatorRow(suffix: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const now = overrides.createdAt ?? Date.UTC(2026, 6, 3, 9, 0, 0);
  return {
    clerkUserId: `u_${suffix}`,
    email: `${suffix}@example.com`,
    handles: { tiktok: `tt_${suffix}` },
    ownership: "unverified",
    niche: "running and marathon training",
    timezone: "UTC",
    quietHours: { start: "22:00", end: "07:00" },
    tone: "friend",
    mode: "full",
    dossierVersion: 0,
    notes: [],
    affinities: [],
    experiments: [],
    channel: { paired: false },
    plan: { status: "trialing", founding: true },
    createdAt: now,
    // Synthetic pilots represent an admitted account by default. Real users
    // can enter the beta only by granting this separately at redemption.
    ...(overrides.beta ? {aiSharing:{enabled:true,version:1,revision:1,updatedAt:now}} : {}),
    ...overrides,
  };
}

export async function seedCreator(ctx: InsertCtx, suffix: string, overrides: Record<string, unknown> = {}): Promise<Id<"creators">> {
  const id = await ctx.db.insert("creators", creatorRow(suffix, overrides) as WithoutSystemFields<Doc<"creators">>);
  // `t.run` hands tests the raw writer, which skips the trigger; keep the schedule row true here.
  await syncSchedule(ctx.db, id);
  return id;
}
