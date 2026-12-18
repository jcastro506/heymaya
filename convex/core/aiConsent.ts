/** Consent to share beta content with model providers is separate from
 * research, age, subscription state, marketing and phone opt-out. */
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalQuery, type ActionCtx } from "../_generated/server";
import { mutation } from "../lib/functions";
import { creatorForIdentity } from "./identity";

import { DISCLOSURE_VERSION, betaPermission } from "./paused";
import { needsInvite } from "../onboarding/access";
export { DISCLOSURE_VERSION, betaPermission };

export const mayUse = internalQuery({
  args: { creatorId: v.id("creators") },
  returns: v.boolean(),
  handler: async (ctx, { creatorId }) => {
    const c = await ctx.db.get(creatorId);
    if (!c || c.plan.status === "deleting" || !betaPermission(c)) return false;
    return c.plan.status !== "onboarding" || !(await needsInvite(ctx, c));
  },
});

export async function aiAllowed(
  ctx: Pick<ActionCtx, "runQuery">,
  creatorId: Id<"creators">,
): Promise<boolean> {
  if (!creatorId) return false;
  try {
    return (
      (await ctx.runQuery(internal.core.aiConsent.mayUse, { creatorId })) ===
      true
    );
  } catch {
    return false;
  }
}

export const set = mutation({
  args: { owner: v.id("creators"), enabled: v.boolean(), revision: v.number() },
  returns: v.object({ ok: v.boolean(), error: v.optional(v.string()) }),
  handler: async (ctx, a) => {
    const c = await creatorForIdentity(ctx);
    if (
      !c?.beta ||
      c._id !== a.owner ||
      c.plan.status === "deleting" ||
      a.revision !== (c.aiSharing?.revision ?? 0)
    )
      return {
        ok: false,
        error: "This setting changed. Reopen Settings and try again.",
      };
    if (
      c.aiSharing?.version === DISCLOSURE_VERSION &&
      c.aiSharing.enabled === a.enabled
    )
      return { ok: true };
    const now = Date.now();
    // Invalidate queued messages and weekly Deals jobs, even after a later
    // re-enable. Preserve independent pauses, STOP and the account.
    await ctx.db.patch(c._id, {
      aiSharing: {
        enabled: a.enabled,
        version: DISCLOSURE_VERSION,
        revision: a.revision + 1,
        updatedAt: now,
      },
      contactEpoch: (c.contactEpoch ?? 0) + 1,
      updatedAt: now,
    });
    return { ok: true };
  },
});
