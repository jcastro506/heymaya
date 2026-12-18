/**
 * "Stop texting me first" (2026-10-06). Their own pause is its own field, never the billing status:
 * a tester texted STOP, a routine Stripe event wrote "trialing" over "paused" three days later and she
 * was texted again, then "resume" (which set a trial to "active") found nothing to undo. One definition,
 * read by the send path, the scout's rails, the week plan and the schedule rows.
 */
import type { MutationCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";

export const DISCLOSURE_VERSION = 1;
export function betaPermission(c: Pick<Doc<"creators">, "beta" | "aiSharing">) {
  return (
    !c.beta ||
    (c.aiSharing?.version === DISCLOSURE_VERSION && c.aiSharing.enabled)
  );
}

/** Pure: true when they asked her to stop texting first, or their subscription is paused at Stripe. */
export function pausedByThem(c: Pick<Doc<"creators">, "messagingPausedAt" | "plan" | "beta" | "aiSharing"> & { channel?: { optedOutAt?: number } }): boolean {
  return !betaPermission(c) || c.messagingPausedAt !== undefined || c.channel?.optedOutAt !== undefined || c.plan.status === "paused";
}

/** Pure: the billing status a resume returns a legacy pause to (old stops wrote "paused" into the plan). */
export function statusAfterLegacyPause(plan: Doc<"creators">["plan"], now: number): Doc<"creators">["plan"]["status"] {
  if (!plan.stripeSubscriptionId) return "active";
  return plan.trialEndsAt && plan.trialEndsAt > now ? "trialing" : "active";
}

export const PAUSE = /^\s*(?:please[,\s]+)?(?:stop(?: (?:texting|messaging|contacting) me(?: first)?)?|pause(?: (?:texts|messages))?|unsubscribe|opt[ -]?out|too much|enough|shut up|be quiet|mute|(?:do not|don['’]?t) (?:text|message|contact) me(?: first| anymore)?)(?:[,\s]+please)?\s*[.!]*\s*$/i;
export const RESUME = /^\s*(?:resume|unpause|unmute|unstop|resume (?:texts|messages)|start (?:texting|messaging) me(?: again)?)\s*[.!]*\s*$/i;

export async function pauseCreator(ctx: MutationCtx, c: Doc<"creators">, keyword = false, newEvent = false): Promise<boolean> {
  const already = keyword ? c.channel.optedOutAt !== undefined : c.messagingPausedAt !== undefined;
  // A new, distinct STOP invalidates any intervening RESUME still in flight,
  // without granting another raw confirmation. Duplicate events never reach here.
  if (already && !newEvent) return false;
  const now = Date.now();
  await ctx.db.patch(c._id, {
    ...(keyword ? { channel: { ...c.channel, optedOutAt: now } } : { messagingPausedAt: now }),
    contactEpoch: (c.contactEpoch ?? 0) + 1, updatedAt: now,
  });
  return !already;
}
