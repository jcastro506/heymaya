/** Public evidence can be shared. Membership and all downstream decisions
 * stay local. Scheduling arguments can outlive an unsubscribe. */
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import {
  eligible,
  dueTopics,
  regionFor,
  type WatchRow,
  type WatchGroup,
  type TopicGroup,
  topicsOf,
  DAY_MS,
} from "../lib/discovery";
import { normalizeHandle } from "../reads/key";
import { internalMutation } from "../lib/functions";

import { internalQuery, internalAction } from "../_generated/server";
import { internal } from "../_generated/api";
import { v } from "convex/values";
import { discoveryCounts } from "../lib/discovery";

type Reader = Pick<QueryCtx, "db">;
export function scheduleFor(ctx: Reader, id: Id<"creators">) {
  return ctx.db
    .query("schedule")
    .withIndex("by_creator", (q) => q.eq("creatorId", id))
    .first();
}

export function groupAccounts(rows: Doc<"trackedAccounts">[]) {
  const groups = new Map<string, WatchGroup>();
  for (const t of rows) {
    if (t.status !== "active" || t.platform !== "tiktok") continue;
    const handle = normalizeHandle(t.handle);
    if (!handle || handle.length > 64) continue;
    const group = groups.get(handle) ?? { handle, platform: t.platform, rows: [] as WatchRow[] };
    group.rows.push({ id: t._id, creatorId: t.creatorId });
    groups.set(handle, group);
  }
  return [...groups.values()];
}

export async function member(ctx: Reader, row: WatchRow, handle: string, scoped?: Id<"creators">) {
  if (scoped && row.creatorId !== scoped) return null;
  const t = await ctx.db.get(row.id);
  if (
    !t ||
    t.status !== "active" ||
    t.creatorId !== row.creatorId ||
    t.platform !== "tiktok" ||
    normalizeHandle(t.handle) !== handle
  )
    return null;
  const schedule = await scheduleFor(ctx, t.creatorId);
  // Watching a public account is also available in the app before phone pairing.
  return eligible(schedule ? { ...schedule, paired: true } : null, !!scoped) ? t : null;
}

export async function follows(
  ctx: Reader,
  id: Id<"creators">,
  source: Pick<TopicGroup, "keyword" | "region">,
  now: number,
  scoped?: Id<"creators">,
) {
  if (scoped && scoped !== id) return false;
  const row = await scheduleFor(ctx, id);
  if (!row || !eligible(row, !!scoped)) return false;
  return (source.region ?? "US") === regionFor(row.timezone, row.discoveryRegion) && dueTopics(row, now).includes(source.keyword);
}

/** One compact ranking per actual read. A second subscription page or a
 * redelivered batch cannot add a duplicate observation. */
export async function snapshot<T>(ctx: MutationCtx, key: string | undefined, at: number, build: () => Promise<T>): Promise<T> {
  if (!key) return build();
  const kind = "discovery.v1";
  const row = await ctx.db
    .query("readCache")
    .withIndex("by_key", (q) => q.eq("kind", kind).eq("key", key))
    .unique();
  if (row && row.fetchedAt === at) return row.value as T;
  // Results can arrive out of order. Never mislabel a newer snapshot with
  // an older time or let a late completion replace it.
  if (row && row.fetchedAt !== undefined && row.fetchedAt > at) return build();
  const value = await build();
  const data = { kind, key, params: {}, fetchedAt: at, expiresAt: at + DAY_MS, value };
  if (row) await ctx.db.replace(row._id, data);
  else await ctx.db.insert("readCache", data);
  return value;
}

/** Single-post evidence is indexed including historical rows. Exclude
 * recent multi-post sound signals without loading a lifetime of tool traces. */
export async function seenPost(ctx: Reader, id: Id<"creators">, postId: string) {
  const single = await ctx.db
    .query("signals")
    .withIndex("by_creator_post", (q) => q.eq("creatorId", id).eq("sourcePostIds", [postId]))
    .first();
  if (single) return true;
  const recent = await ctx.db
    .query("signals")
    .withIndex("by_creator_sound", (q) => q.eq("creatorId", id).eq("kind", "sound"))
    .order("desc")
    .take(12);
  return recent.some((r) => r.sourcePostIds.includes(postId));
}

export async function observe(ctx: MutationCtx, obs: Omit<Doc<"observations">, "_id" | "_creationTime">) {
  // A weekly trend should not be sustained by fetching the same old page.
  // A new sample of an old public post is useful only for disclosed campaigns.
  if (obs.ageHours > 7 * 24 && !obs.paidPromotion) return false;
  if (obs.ageHours > 30 * 24) return false;
  // One current fact per provenance. A post found in two searches can
  // appear under both. Count it only once when combining those searches.
  const prev = await ctx.db
    .query("observations")
    .withIndex("by_source_post", (q) =>
      q.eq("platform", obs.platform).eq("postId", obs.postId).eq("region", obs.region).eq("keywords", obs.keywords),
    )
    .order("desc")
    .first();
  if (prev) {
    if (prev.sampledAt >= obs.sampledAt || prev.authorHandle !== obs.authorHandle) return false;
    await ctx.db.replace(prev._id, obs);
    return false;
  }
  await ctx.db.insert("observations", obs);
  return true;
}

/** Bounded indexed reads for this creator's sources. No fallback to the
 * most popular global pages. Before markets were stored, searches were US. */
export async function lanePosts(
  ctx: Reader,
  id: Id<"creators">,
  now: number,
  options: { days: number; watched?: boolean; perTopic?: number; topics?: number },
) {
  const row = await scheduleFor(ctx, id);
  if (!row) return [];
  const since = now - options.days * DAY_MS;
  const region = regionFor(row.timezone, row.discoveryRegion);
  const keywords = topicsOf(row).slice(0, options.topics ?? 8);
  const own = normalizeHandle(row.handles.tiktok ?? "");
  const posts = new Map<string, Doc<"observations">>();
  const add = (o: Doc<"observations">, fromSearch: boolean) => {
    if (
      o.platform !== "tiktok" ||
      o.paidPromotion ||
      !o.authorHandle ||
      normalizeHandle(o.authorHandle) === own ||
      o.createTime < since ||
      o.createTime > now ||
      o.sampledAt > now ||
      (o.region && o.region !== region)
    )
      return;
    const existing = posts.get(o.postId);
    const current = existing && existing.sampledAt > o.sampledAt ? existing : o;
    // Disclose the matched topics only, never a list of unrelated searches
    // that happened to surface the same author.
    const matched = fromSearch ? o.keywords.filter((k) => keywords.includes(k)) : [];
    posts.set(o.postId, { ...current, keywords: [...new Set([...(existing?.keywords ?? []), ...matched])] });
  };
  for (const keyword of keywords) {
    const limit = options.perTopic ?? 80;
    for (const market of region === "US" ? [region, undefined] : [region]) {
      const rows = await ctx.db
        .query("observations")
        .withIndex("by_topic", (q) =>
          q.eq("region", market).eq("keywords", [keyword]).gte("sampledAt", since).lte("sampledAt", now),
        )
        .order("desc")
        .take(limit);
      for (const o of rows) add(o, true);
      if (rows.length >= limit) break;
    }
  }
  if (options.watched) {
    const tracked = await ctx.db
      .query("trackedAccounts")
      .withIndex("by_owner_status", (q) => q.eq("creatorId", id).eq("status", "active"))
      .take(32);
    for (const handle of new Set(tracked.filter((t) => t.platform === "tiktok").map((t) => normalizeHandle(t.handle)))) {
      const rows = await ctx.db
        .query("observations")
        .withIndex("by_author", (q) =>
          q.eq("platform", "tiktok").eq("authorHandle", handle).gte("sampledAt", since).lte("sampledAt", now),
        )
        .order("desc")
        .take(32);
      for (const o of rows) add(o, false);
    }
  }
  return [...posts.values()].sort((a, b) => b.sampledAt - a.sampledAt);
}

export const trim = internalMutation({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("observations")
      .withIndex("by_sampledAt", (q) => q.lt("sampledAt", Date.now() - 30 * DAY_MS))
      .take(1000);
    for (const row of rows) await ctx.db.delete(row._id);
    return rows.length;
  },
});

/** Aggregate only. The operator can compare served subscriptions with
 * successful origin reads, then reconcile the actual vendor ledger. */
const empty = () => ({ ...discoveryCounts(), batches: 0 });
type Counts = ReturnType<typeof empty>;
type Summary = { sampler: Counts; sweep: Counts };
const totals = (): Summary => ({ sampler: empty(), sweep: empty() });
function merge(into: Counts, other: Partial<Counts>) {
  for (const key of Object.keys(into) as (keyof Counts)[]) {
    const n = other[key];
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0) continue;
    if (key === "oldestAgeMs") into[key] = Math.max(into[key], n);
    else into[key] += n;
  }
}

export const countsPage = internalQuery({
  args: { since: v.number(), until: v.number(), cursor: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ counts: Summary; next?: string }> => {
    const page = await ctx.db
      .query("vendorHealth")
      .withIndex("by_vendor_at", (q) => q.eq("vendor", "scrapecreators").gte("at", a.since).lt("at", a.until))
      .paginate({ cursor: a.cursor ?? null, numItems: 500, maximumBytesRead: 1_000_000 });
    const counts = totals();
    for (const row of page.page) {
      if (row.check !== "read" || !row.detail?.counts || row.detail.creatorId !== undefined) continue;
      const job = row.detail.job;
      if (job === "sampler" || job === "sweep") merge(counts[job as keyof Summary], { ...row.detail.counts, batches: 1 });
    }
    return { counts, next: page.isDone ? undefined : page.continueCursor };
  },
});

function describe(counts: Counts) {
  return {
    ...counts,
    readFailures: counts.requested - counts.successful,
    grouped: counts.subscriptions - counts.successful,
    savedAgainstPerSubscriber: counts.subscriptions - counts.upstream,
    successfulReuse: counts.subscriptions ? (counts.subscriptions - counts.upstream) / counts.subscriptions : null,
  };
}

export const report = internalAction({
  args: { since: v.number(), until: v.optional(v.number()), cursor: v.optional(v.string()) },
  handler: async (
    ctx,
    a,
  ): Promise<{
    since: number;
    until: number;
    sampler: ReturnType<typeof describe>;
    sweep: ReturnType<typeof describe>;
    complete: boolean;
    next?: string;
  }> => {
    const counts = totals();
    const until = a.until ?? Date.now();
    let cursor = a.cursor;
    for (let i = 0; i < 100; i++) {
      const part = await ctx.runQuery(internal.scout.discovery.countsPage, { since: a.since, until, cursor });
      merge(counts.sampler, part.counts.sampler);
      merge(counts.sweep, part.counts.sweep);
      cursor = part.next;
      if (!cursor) break;
    }
    return {
      since: a.since,
      until,
      sampler: describe(counts.sampler),
      sweep: describe(counts.sweep),
      complete: !cursor,
      next: cursor,
    };
  },
});
