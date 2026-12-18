/** Direct Gemini returns token counts. Each inference, including a paid
 * failure or an overload followed by a retry, gets one ledger row. */
import { internal } from "../../_generated/api";
import type { ActionCtx } from "../../_generated/server";
import type { Id } from "../../_generated/dataModel";
import type { WatchResult } from "./client";

export function isOverloaded(reason: string | undefined): boolean {
  return /high demand|overloaded|unavailable|try again later|resource.?exhausted|timed? ?out|timeout|\b(429|503|504)\b/i.test(
    reason ?? "",
  );
}

export async function recordWatch(
  ctx: Pick<ActionCtx, "runMutation">,
  r: WatchResult,
  meta: { creatorId?: Id<"creators">; purpose: string; model: string; started: number; seconds?: number },
) {
  if (!r.ok && r.blocked) return;
  const usage = r.usage;
  const seconds = meta.seconds;
  await ctx.runMutation(internal.core.costs.record, {
    creatorId: meta.creatorId,
    vendor: "gemini",
    resource: usage?.model ?? meta.model,
    purpose: meta.purpose,
    promptTokens: usage?.promptTokens,
    completionTokens: usage?.outputTokens,
    costUsd: usage?.costUsd,
    costSource: "endpoint_table",
    latencyMs: Math.max(0, Date.now() - meta.started),
    mediaSeconds: seconds && Number.isFinite(seconds) && seconds > 0 ? seconds : undefined,
    succeeded: r.ok,
    failureKind: r.ok ? undefined : isOverloaded(r.reason) ? "overload" : "watch_failed",
  });
}
