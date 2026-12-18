/** Shared checks for Google reads, writes, refreshes and consent changes. */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { GOOGLE_SCOPES } from "../integrations/google/calendar";

type Reader = Pick<QueryCtx, "db">;

export function eligible(c: Doc<"creators"> | null): c is Doc<"creators"> {
  return !!c && c.plan.status !== "deleting" && c.plan.status !== "canceled";
}

export function generation(conn: Doc<"connections">): string {
  return conn.calendarGeneration ?? String(conn._id);
}

export function usable(conn: Doc<"connections"> | null): conn is Doc<"connections"> & { tokenRef: string } {
  return !!conn && conn.provider === "google_calendar" && !!conn.tokenRef
    && (conn.status === "connected" || conn.status === "attention");
}

export function sufficientScope(scope?: string) {
  const scopes = new Set((scope ?? "").trim().split(/\s+/));
  return scopes.size === GOOGLE_SCOPES.length && GOOGLE_SCOPES.every((item) => scopes.has(item));
}

export async function connectionFor(ctx: Reader, creatorId: Id<"creators">): Promise<Doc<"connections"> | null> {
  return await ctx.db.query("connections").withIndex("by_creator", (q) =>
    q.eq("creatorId", creatorId).eq("provider", "google_calendar")).unique();
}

export async function currentGrant(ctx: Reader, creatorId: Id<"creators">, expected: string): Promise<boolean> {
  const conn = await connectionFor(ctx, creatorId);
  return usable(conn) && generation(conn) === expected && eligible(await ctx.db.get(creatorId));
}

/** Remove imported titles, URLs and suggestions together. Device busy intervals are independent. */
export async function clearGoogleImports(ctx: MutationCtx, creatorId: Id<"creators">, keep?: Set<string>) {
  const events = await ctx.db.query("calendarEvents").withIndex("by_creator_start", (q) => q.eq("creatorId", creatorId)).collect();
  const kept = new Set<string>();
  for (const event of events) {
    if (event.calendarId === "device" || event.externalId.startsWith("device:") || keep?.has(event.calendarId)) {
      kept.add(event.externalId);
      continue;
    }
    await ctx.db.delete(event._id);
  }
  const signals = await ctx.db.query("signals").withIndex("by_creator_calendar",
    (q) => q.eq("creatorId", creatorId).gt("calendarEventId", "")).collect();
  for (const signal of signals) {
    const id = signal.calendarEventId;
    if (signal.kind === "calendar" && id && !id.startsWith("device:") && !kept.has(id)) await ctx.db.delete(signal._id);
  }
}

export async function invalidateCalendarRequests(ctx: MutationCtx, creatorId: Id<"creators">) {
  const requests = await ctx.db.query("oauthStates").withIndex("by_creator", (q) => q.eq("creatorId", creatorId)).collect();
  for (const request of requests) if (request.provider === "google") await ctx.db.delete(request._id);
}
