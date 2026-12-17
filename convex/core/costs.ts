/**
 * Cost recording for model calls (plan §3, §16.4). One row per call, on success and
 * on failure, because a timed-out or empty completion still cost money. Vendor-reported
 * usage when the vendor gives it; the row is never computed from local price math.
 */

import { internalQuery, type MutationCtx } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { v } from "convex/values";
import { addExpense, kindForCost } from "./budgets";
import type { Doc, Id } from "../_generated/dataModel";
import { isRealCreator } from "../config/costs";

const vendorArg = v.union(
  v.literal("scrapecreators"),
  v.literal("gemini"),
  v.literal("openrouter"),
  v.literal("zernio"),
  v.literal("groq"),
  v.literal("telegram"),
  v.literal("claw"),
  v.literal("tavily"),
);

export function summarizeLatency(rows: Array<{ kind: string; latencyMs?: number; succeeded?: boolean; failureKind?: string }>): Array<{ purpose: string; calls: number; p50Ms: number; p95Ms: number; failures: number; failureKinds: Record<string, number> }> {
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    if (typeof row.latencyMs !== "number") continue;
    const purpose = row.kind.split(":", 1)[0];
    groups.set(purpose, [...(groups.get(purpose) ?? []), row]);
  }
  return [...groups.entries()].map(([purpose, values]) => {
    const times = values.map((row) => row.latencyMs!).sort((a, b) => a - b);
    const at = (p: number) => times[Math.min(times.length - 1, Math.ceil(times.length * p) - 1)];
    const failureKinds: Record<string, number> = {};
    for (const row of values.filter((value) => value.succeeded === false)) failureKinds[row.failureKind ?? "unknown"] = (failureKinds[row.failureKind ?? "unknown"] ?? 0) + 1;
    return { purpose, calls: values.length, p50Ms: at(0.5), p95Ms: at(0.95), failures: values.filter((value) => value.succeeded === false).length, failureKinds };
  }).sort((a, b) => b.p95Ms - a.p95Ms);
}

export const latencyReport = internalQuery({
  args: { since: v.number(), creatorIds: v.optional(v.array(v.id("creators"))) },
  handler: async (ctx, a) => {
    const allowed = a.creatorIds ? new Set(a.creatorIds.map(String)) : null;
    const rows = await ctx.db.query("costEvents").withIndex("by_at", (q) => q.gte("at", a.since)).collect();
    return summarizeLatency(rows.filter((row) => !allowed || (row.creatorId && allowed.has(String(row.creatorId)))));
  },
});

type Event = Doc<"costEvents">;
type Creator = Doc<"creators">;
export function costCohort(c: Creator | null, hadOwner: boolean): NonNullable<Event["cohort"]> {
  if (!c || c.plan.status === "deleting") return hadOwner ? "unassigned" : "shared";
  if (!isRealCreator(c) || c.beta?.slot === 0) return "sample";
  return c.beta ? "pilot" : "member";
}

/** The old zero placeholder is ambiguous. Flag it rather than assuming a
 * free service. A new, explicitly reported zero is a known price. */
export function unpriced(e: Pick<Event,"costSource"|"costUsd"|"cohort">) {
  return e.costSource === "unknown" || (!e.cohort && e.costUsd === 0) || !Number.isFinite(e.costUsd) || e.costUsd < 0;
}

export async function recordExpense(ctx: MutationCtx, a: {
  creatorId?: Id<"creators">; vendor: Event["vendor"]; kind:string; purpose:string; resource:string;
  at:number; unit: NonNullable<Event["unit"]>; units:number; costUsd?:number; costSource?:Event["costSource"];
  environment?:string; latencyMs?:number; succeeded?:boolean; failureKind?:string;
  promptTokens?:number; completionTokens?:number; mediaSeconds?:number; cachedTokens?:number;
}) {
  const c = a.creatorId ? await ctx.db.get(a.creatorId) : null;
  const owner = c?.plan.status === "deleting" ? null : c;
  const known = typeof a.costUsd === "number" && Number.isFinite(a.costUsd) && a.costUsd >= 0 && a.costSource !== "unknown";
  const price = known ? a.costUsd! : 0;
  const units = Number.isFinite(a.units) && a.units >= 0 ? a.units : 0;
  const cohort = costCohort(owner, Boolean(a.creatorId));
  await ctx.db.insert("costEvents", {
    creatorId: owner?._id, cohort, vendor:a.vendor, kind:a.kind, unit:a.unit, units, at:a.at,
    costUsd:price, costSource:known ? a.costSource ?? "vendor_reported" : "unknown",
    environment:a.environment ?? process.env.ENVIRONMENT_NAME ?? "local",
    latencyMs:a.latencyMs,succeeded:a.succeeded,failureKind:a.failureKind,
    promptTokens:a.promptTokens,completionTokens:a.completionTokens,mediaSeconds:a.mediaSeconds,cachedTokens:a.cachedTokens,
  });
  const kind = kindForCost(a.vendor,a.purpose,a.resource);
  if (owner && kind) await addExpense(ctx,owner,a.at,kind,units,price);
}

export const record = internalMutation({
  args: {
    creatorId: v.optional(v.id("creators")),
    vendor: vendorArg,
    resource: v.string(), // the model id or endpoint
    purpose: v.string(), // the skill or job kind
    costUsd: v.optional(v.number()),
    units: v.optional(v.number()),
    mediaSeconds: v.optional(v.number()),
    unit: v.optional(v.union(v.literal("tokens"), v.literal("credits"), v.literal("requests"), v.literal("images"))),
    promptTokens: v.optional(v.number()),
    completionTokens: v.optional(v.number()),
    cachedTokens: v.optional(v.number()),
    latencyMs: v.optional(v.number()),
    succeeded: v.optional(v.boolean()),
    failureKind: v.optional(v.string()),
    now: v.optional(v.number()),
    costSource: v.optional(v.union(v.literal("vendor_reported"), v.literal("endpoint_table"), v.literal("tier_table"))),
  },
  handler: async (ctx, a) => {
    const unit = a.unit ?? (a.vendor === "scrapecreators" || a.vendor === "tavily" ? "credits" : "tokens");
    const units = a.units ?? ((unit === "credits" && !a.promptTokens) ? 1 : (a.promptTokens ?? 0) + (a.completionTokens ?? 0));
    await recordExpense(ctx, { ...a, kind:a.purpose+":"+a.resource, at:a.now ?? Date.now(), unit, units });
    return null;
  },
});
