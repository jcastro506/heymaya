import { clip } from "../lib/clip";
/**
 * Connected numbers, the network half (plan Sprint 4e). Ingestion is code (law 3): she
 * never touches Zernio; rows do.
 *
 *   bootstrap — once per connection: ninety days from `/v1/analytics`, paged (page AND limit,
 *               or the API answers 400), joined to `ownPosts`, written as `connected`.
 *   delta     — hourly, fleet-wide: `/v1/analytics/delta?cursor=` returns only what changed
 *               across every account we can read (their figure: 1,599 calls/h → 205). The
 *               cursor lives in `syncState`; the first call with no cursor returns an empty
 *               page plus the feed's position.
 *   followers — daily, into `followerSnapshots` (needs their analytics add-on).
 *
 * Connected wins over public and is labelled; `reachMultiple` is written where reach exists.
 * A failure is a `vendorHealth` row, never a silence.
 */

import { connectionFor, granted, handleOf, removedPost, REMOVAL_RETENTION_MS, simulated, stillGranted, type Grant } from "./access";
import { clearTikTokEvidence } from "../taste/separation";
import { v } from "convex/values";
import { appendHistory } from "../core/normal";
import { entitlementsFor } from "../billing/tiers";
import { internalAction, internalQuery, type ActionCtx, type QueryCtx, type MutationCtx } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { zernioClient, ZernioError } from "../integrations/zernio/index";
import { accountRow, normalizeConnected, postIdFromUrl, type Connected, type ZernioPostRow } from "./analytics";

const PAGE = 100;
const BOOTSTRAP_DAYS = 90;

function client() {
  return zernioClient(process.env.ZERNIO_API_KEY ?? "");
}

/** Pure: which own-post row a connected row belongs to. Native id first, then the platform URL. */
export function matchOwnPost<T extends { platform: string; postId: string; url: string }>(rows: T[], c: Connected): T | null {
  const sameUrl = (a: string, b: string) => a.replace(/\?.*$/, "").replace(/\/$/, "").toLowerCase() === b.replace(/\?.*$/, "").replace(/\/$/, "").toLowerCase();
  return (
    rows.find((r) => r.platform === c.platform && c.postId && r.postId === c.postId) ??
    rows.find((r) => r.platform === c.platform && c.url && sameUrl(r.url, c.url)) ??
    rows.find((r) => r.platform === c.platform && c.postId && postIdFromUrl(r.url) === c.postId) ??
    null
  );
}

/** Pure: their normal reach, the median over posts that have one. */
export function normalReach(rows: Array<{ promotedAt?: number; connected?: { reach: number | null } | null }>): number | null {
  const xs = rows.filter(r=>r.promotedAt===undefined).map((r) => r.connected?.reach ?? null).filter((x): x is number => x !== null && x > 0).sort((a, b) => a - b);
  return xs.length >= 3 ? xs[Math.floor(xs.length / 2)] : null;
}

export const ownPostsFor = internalQuery({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<Doc<"ownPosts">[]> =>
    (await ctx.db.query("ownPosts").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).order("desc").take(200)) as Doc<"ownPosts">[],
});

/**
 * Never fill unavailable counters with zero, invent a date or overwrite a newer
 * observation. Public counters stay beside the private block. A connected-only
 * post needs every mandatory counter before it can enter the ordinary catalogue.
 */
export async function writeConnected(ctx: Pick<MutationCtx,"db">, a: {
  creatorId:Id<"creators">; accountId:string; connected:Connected; caption?:string;
  feed?: boolean; baselineStartedAt?: number; username?: string;
}): Promise<{ownPostId:Id<"ownPosts">; created:boolean} | null> {
  const c = a.connected;
  const now = Date.now();
  if (!c.postId || c.syncStatus !== "synced" || c.asOf === null || !Number.isFinite(c.asOf) ||
      c.asOf <= 0 || c.asOf > now || (c.publishedAt !== null && c.publishedAt > c.asOf) ||
      (c.url && postIdFromUrl(c.url) !== c.postId)) return null;
  const exact = await ctx.db.query("ownPosts").withIndex("by_creator_post", q =>
    q.eq("creatorId", a.creatorId).eq("platform", c.platform).eq("postId", c.postId!)).first();
  const rows = await ctx.db.query("ownPosts").withIndex("by_creator", q => q.eq("creatorId", a.creatorId)).order("desc").take(60);
  const match = exact ?? matchOwnPost(rows, c);
  // Feed order supersedes the sync cycle start date, which can move backwards.
  // Outside that ordered feed, never let an older snapshot replace a newer one.
  if ((match?.connected?.accountId && match.connected.accountId !== a.accountId) ||
      (match && a.username && handleOf(match.url.match(/\/@([^/]+)\//)?.[1]) !== a.username) ||
      (!a.feed && match?.connected?.asOf != null && match.connected.asOf > c.asOf) ||
      (a.baselineStartedAt !== undefined && match?.connected?.deltaReceivedAt != null &&
        match.connected.deltaReceivedAt >= a.baselineStartedAt)) return null;
  const counter = (n:number|null): n is number => n !== null && Number.isSafeInteger(n) && n >= 0;
  const base = counter(c.views) && counter(c.likes) && counter(c.comments) && counter(c.shares)
    ? {views:c.views, likes:c.likes, comments:c.comments, shares:c.shares, saves:c.saves ?? undefined} : null;
  if (!base && (!match || match.source === "zernio")) return null;
  if (c.views === null && c.reach === null) return null;
  const normal = normalReach(rows.filter(r => r._id !== match?._id && r.platform === c.platform &&
    r.connected?.accountId === a.accountId && r.connected.syncStatus === "synced" && r.connected.asOf !== null &&
    Math.abs(c.asOf! - r.connected.asOf) <= 48 * 3_600_000));
  const reachMultiple = match?.promotedAt === undefined && c.reach !== null && normal ? Math.round(c.reach / normal * 100) / 100 : undefined;
  const connected = {
    deltaReceivedAt: a.feed ? now : match?.connected?.deltaReceivedAt,
    accountId:a.accountId, asOf:c.asOf, syncStatus:c.syncStatus, views:c.views, likes:c.likes, comments:c.comments,
    shares:c.shares, saves:c.saves, impressions:c.impressions, reach:c.reach, clicks:c.clicks, follows:c.follows,
    avgWatchMs:c.avgWatchMs, totalWatchMs:c.totalWatchMs, skipRatePct:c.skipRatePct, durationSec:c.durationSec,
    completionRate:c.completionRate ?? null, retentionAt3s:match && match.contentType !== "video" ? null : c.retentionAt3s ?? null, profileViews:c.profileViews ?? null, viewSources:c.viewSources ?? null,
    viewerTypes:c.viewerTypes ?? null, viewerCountries:c.viewerCountries ?? null,
  };
  if (match) {
    const latest = c.asOf >= match.metricsAsOf;
    await ctx.db.patch(match._id, {
      connected, reachMultiple,
      ...(latest && c.views !== null ? { history: appendHistory(match.history, { at:c.asOf, views:c.views }) } : {}),
      ...((latest || a.feed) && base && match.source === "zernio" ? {metrics:base, metricsAsOf:c.asOf} : {}),
    });
    return {ownPostId:match._id, created:false};
  }
  if (!base || !c.url || c.publishedAt === null || c.publishedAt <= 0 || !Number.isFinite(c.publishedAt)) return null;
  const caption = (a.caption ?? "").slice(0, 2000);
  const id = await ctx.db.insert("ownPosts", {
    creatorId:a.creatorId, platform:c.platform, postId:c.postId, url:c.url.split(/[?#]/)[0], createTime:c.publishedAt,
    contentType:c.platform === "tiktok" ? (c.url.includes("/photo/") ? "carousel" : "video") : c.durationSec ? "video" : "photo",
    caption, hashtags:Array.from(caption.matchAll(/#([\p{L}\p{N}_]+)/gu)).map(m => m[1].toLowerCase()).slice(0,20),
    metrics:base, metricsAsOf:c.asOf, history:[{at:c.asOf, views:base.views}],
    source:"zernio", connected, reachMultiple,
  });
  return {ownPostId:id, created:true};
}

export const upsert = internalMutation({
  args: {creatorId:v.id("creators"), accountId:v.string(), generation:v.number(), connected:v.any(), caption:v.optional(v.string()),
    lease:v.optional(v.number()), baselineStartedAt:v.optional(v.number())},
  handler: async (ctx,a): Promise<{ownPostId:Id<"ownPosts">; created:boolean} | {missing:true} | null> => {
    if (a.lease !== undefined) await requireLease(ctx, a.lease);
    const conn = await connectionFor(ctx, a.creatorId);
    const grant = granted(conn, await ctx.db.get(a.creatorId));
    const c = a.connected as Connected;
    if (!grant || grant.accountId !== a.accountId || grant.generation !== a.generation || grant.platform !== c.platform ||
      !c.postId || removedPost(conn, c.postId)) return null;
    if (c.url && grant.username && handleOf(c.url.match(/\/@([^/]+)\//)?.[1]) !== grant.username) return null;
    if (a.lease !== undefined && !c.url && !await ctx.db.query("ownPosts").withIndex("by_creator_post", q =>
      q.eq("creatorId", a.creatorId).eq("platform", c.platform).eq("postId", c.postId!)).first()) return { missing: true };
    return await writeConnected(ctx, {...a, feed: a.lease !== undefined, username: grant.username});
  },
});

async function pullAccount(accountId: string, profileId: string, run: (rows: ZernioPostRow[]) => Promise<void>): Promise<number> {
  const c = client();
  const fromDate = new Date(Date.now() - BOOTSTRAP_DAYS * 86_400_000).toISOString().slice(0, 10);
  let page = 1, total = 0;
  for (;;) {
    const res = await c.request<{ posts?: ZernioPostRow[]; pagination?: { pages?: number } }>("/api/v1/analytics", { query: { profileId, accountId, platform:"tiktok", fromDate, page, limit: PAGE } });
    if (!Array.isArray(res?.posts)) throw new Error("Missing analytics posts");
    const posts = res.posts;
    await run(posts);
    total += posts.length;
    // Pages may be short or empty before the final page, for example after a deletion.
    const pages = res.pagination?.pages ?? 1;
    if (!Number.isSafeInteger(pages) || pages < 0 || pages > 100) throw new Error("Invalid analytics pagination");
    if (page >= pages) break;
    page++;
  }
  return total;
}

/** Once per connection (and on demand): ninety days of every connected account. */
export const bootstrap = internalAction({
  args: { creatorId: v.id("creators"), generation:v.optional(v.number()), retried:v.optional(v.boolean()) },
  handler: async (ctx, a): Promise<{ accounts: number; rows: number; written: number; created: number; detail?: string }> => {
    const conn = await ctx.runQuery(internal.connections.zernio.connection, { creatorId: a.creatorId });
    const accounts = (await ctx.runQuery(internal.connections.insightsSync.state, {creatorId:a.creatorId}))
      .filter(x => a.generation === undefined || x.generation === a.generation);
    if (!conn?.zernioProfileId || accounts.length === 0) return { accounts: 0, rows: 0, written: 0, created: 0, detail: "no connected account with analytics access" };
    let rows = 0, written = 0, created = 0;
    try {
      // Anchor the feed before the first snapshot, avoiding a gap in between.
      if (!await ctx.runQuery(internal.connections.sync.cursor, { key: DELTA_KEY })) {
        await ctx.runAction(internal.connections.sync.delta, {});
        if (!await ctx.runQuery(internal.connections.sync.cursor, { key: DELTA_KEY })) {
          if (!a.retried) await ctx.scheduler.runAfter(30_000,internal.connections.sync.bootstrap,{
            creatorId:a.creatorId, generation:accounts[0].generation, retried:true,
          });
          throw new Error("Analytics feed unavailable");
        }
      }
      const baselineStartedAt = Date.now();
      for (const acc of accounts) {
        rows += await pullAccount(acc.accountId, conn.zernioProfileId, async (posts) => {
          for (const p of posts) {
            const scoped = accountRow(p, acc.accountId, acc.profileId);
            const c = scoped && normalizeConnected(scoped);
            if (!c || c.platform !== acc.platform) continue;
            const r = await ctx.runMutation(internal.connections.sync.upsert, {
              creatorId:a.creatorId, accountId:acc.accountId, generation:acc.generation, connected:c, baselineStartedAt,
              caption:typeof p.content === "string" ? p.content : "",
            });
            if (!r || "missing" in r) continue;
            written++;
            if (r.created) created++;
          }
        });
      }
      await ctx.runMutation(internal.connections.zernio.recordHealth, { check: "bootstrap", ok: true, detail: `${written} rows across ${accounts.length} accounts` });
      // Posts the account brought in need their multiple of the creator's usual, or the standout pick, the lane
      // read and the dossier never see them (2026-11-04: 17 of a tester's 27 posts had none).
      if (created > 0) await ctx.runMutation(internal.onboarding.ingest.computeMultiples, { creatorId: a.creatorId });
      return { accounts: accounts.length, rows, written, created };
    } catch (e) {
      const detail = e instanceof Error ? clip(e.message, 200) : "bootstrap failed";
      await ctx.runMutation(internal.connections.zernio.recordHealth, { check: "bootstrap", ok: false, detail });
      return { accounts: accounts.length, rows, written, created, detail };
    }
  },
});

// ------------------------------------------------------------------ the delta

export const cursor = internalQuery({
  args: { key: v.string() },
  handler: async (ctx, a): Promise<string | null> => ((await ctx.db.query("syncState").withIndex("by_key", (q) => q.eq("key", a.key)).first()) as Doc<"syncState"> | null)?.value ?? null,
});

export const setCursor = internalMutation({
  args: { key: v.string(), value: v.string() },
  handler: async (ctx, a): Promise<null> => {
    const row = (await ctx.db.query("syncState").withIndex("by_key", (q) => q.eq("key", a.key)).first()) as Doc<"syncState"> | null;
    if (row) await ctx.db.patch(row._id, { value: a.value, updatedAt: Date.now() });
    else await ctx.db.insert("syncState", { key: a.key, value: a.value, updatedAt: Date.now() });
    return null;
  },
});

/** The plan's connected-account cap (§26). */
export const accountCap = internalQuery({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<number> => {
    const c = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    return c ? entitlementsFor(c.plan).accounts : 0;
  },
});

/** Steady-state webhook routing uses a single index. Legacy rows lose this fallback after their first verified reconcile. */
export const accountOwner = internalQuery({
  args: {accountId:v.string(), profileId:v.optional(v.string())},
  handler: async (ctx, a): Promise<Owner | null> => findOwner(ctx, a.accountId, a.profileId),
});

type Owner = Grant & {creatorId:Id<"creators">};

async function findOwner(ctx: Pick<QueryCtx,"db">, accountId:string, profileId?:string): Promise<Owner | null> {
  if (!accountId) return null;
  let found: Owner | null = null;
  const matches = await ctx.db.query("connections").withIndex("by_zernio_account", q => q.eq("zernioAccountId", accountId)).take(3);
  if (matches.length >= 3) return null;
  const pinned = [];
  for (const row of matches) if (!simulated(await ctx.db.get(row.creatorId))) pinned.push(row);
  if (pinned.length > 1) return null;
  if (pinned.length) {
    const conn = pinned[0], grant = granted(conn, await ctx.db.get(conn.creatorId));
    return grant?.accountId === accountId && (!profileId || grant.profileId === profileId) ? {...grant, creatorId:conn.creatorId} : null;
  }
  // Current delta entries include a profile. Even a miss takes an indexed
  // lookup, without scanning other creators' Calendar or TikTok connections.
  const legacy = profileId
    ? ctx.db.query("connections").withIndex("by_zernio_profile", q => q.eq("zernioProfileId", profileId))
    : ctx.db.query("connections").withIndex("by_provider", q => q.eq("provider","zernio").eq("status","connected"))
      .filter(q => q.eq(q.field("zernioAccountId"),undefined));
  for await (const conn of legacy) {
    if (!conn.zernioAccounts?.some(x => x.accountId === accountId)) continue;
    const grant = granted(conn, await ctx.db.get(conn.creatorId));
    if (!grant || grant.accountId !== accountId) continue;
    if (found) return null;
    found = {...grant, creatorId:conn.creatorId};
  }
  return found;
}

export const creatorForAccount = internalQuery({
  args:{accountId:v.string()},
  handler: async (ctx,a): Promise<Id<"creators"> | null> => (await findOwner(ctx, a.accountId))?.creatorId ?? null,
});

export const OWNERS_PAGE = 200;

export const accountOwnersPage = internalQuery({
  args:{cursor:v.union(v.string(),v.null())},
  handler:async (ctx,a): Promise<{owners:Owner[]; isDone:boolean; continueCursor:string}> => {
    const res = await ctx.db.query("connections").withIndex("by_provider", q => q.eq("provider","zernio").eq("status","connected"))
      .paginate({cursor:a.cursor, numItems:OWNERS_PAGE});
    const owners: Owner[] = [];
    for (const conn of res.page) {
      const grant = granted(conn, await ctx.db.get(conn.creatorId));
      if (grant) owners.push({...grant, creatorId:conn.creatorId});
    }
    return {owners, isDone:res.isDone, continueCursor:res.continueCursor};
  },
});

const DELTA_KEY = "zernio:analytics:delta";
const LEASE_KEY = "zernio:analytics:lease";
const LEASE_MS = 3 * 60_000;

function syncRow(ctx: Pick<QueryCtx,"db">, key: string) {
  return ctx.db.query("syncState").withIndex("by_key", q => q.eq("key", key)).unique();
}

/** Cron and analytics.synced can arrive at once. Only one reader may apply
 * changes in cursor order. Death mid-page allows replay after a bounded wait. */
export const claimDelta = internalMutation({
  args: {},
  handler: async (ctx): Promise<{lease:number; cursor:string|null} | null> => {
    const row = await syncRow(ctx, LEASE_KEY);
    const now = Date.now();
    if (row && Number(row.value) > 0 && row.updatedAt + LEASE_MS > now) return null;
    const lease = Math.max(now, Math.abs(Number(row?.value ?? 0)) + 1);
    const patch = { updatedAt: now, value: String(lease) };
    if (row) await ctx.db.patch(row._id, patch);
    else await ctx.db.insert("syncState", {key:LEASE_KEY, ...patch});
    return {lease, cursor:(await syncRow(ctx, DELTA_KEY))?.value || null};
  },
});

async function requireLease(ctx: Pick<QueryCtx,"db">, lease: number) {
  const row = await syncRow(ctx, LEASE_KEY);
  if (!row || lease <= 0 || row.value !== String(lease) || row.updatedAt + LEASE_MS <= Date.now()) {
    throw new Error("Feed claim expired");
  }
  return row;
}

export const releaseDelta = internalMutation({
  args: { lease: v.number(), resume: v.boolean() },
  handler: async (ctx, a): Promise<void> => {
    const row = await syncRow(ctx, LEASE_KEY);
    if (row && row.value === String(a.lease)) {
      await ctx.db.patch(row._id, { value: String(-a.lease), updatedAt: Date.now() });
      if (a.resume) await ctx.scheduler.runAfter(1_000, internal.connections.sync.delta, {});
    }
  },
});

/** After expiry take a new cursor first, then spread the baseline reads over
 * the fleet. Every read and every write rechecks its authorization generation. */
export const recoverPage = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, a): Promise<void> => {
    const page = await ctx.db.query("connections").withIndex("by_provider", q => q.eq("provider","zernio").eq("status","connected"))
      .paginate({ cursor: a.cursor, numItems: OWNERS_PAGE });
    for (const [i, conn] of page.page.entries()) {
      const grant = granted(conn, await ctx.db.get(conn.creatorId));
      if (grant) await ctx.scheduler.runAfter(i * 1_500, internal.connections.sync.bootstrap, {
        creatorId:conn.creatorId, generation:grant.generation,
      });
    }
    if (!page.isDone) await ctx.scheduler.runAfter(OWNERS_PAGE * 1_500, internal.connections.sync.recoverPage, {cursor:page.continueCursor});
  },
});

export const commitDelta = internalMutation({
  args: { lease: v.number(), previous:v.union(v.string(),v.null()), cursor:v.string(), recover:v.boolean() },
  handler: async (ctx, a): Promise<void> => {
    const lease = await requireLease(ctx, a.lease);
    const row = await syncRow(ctx, DELTA_KEY);
    if ((row?.value || null) !== a.previous || !a.cursor) throw new Error("Feed cursor changed");
    const now = Date.now();
    if (row) await ctx.db.patch(row._id, {value:a.cursor, updatedAt:now});
    else await ctx.db.insert("syncState", {key:DELTA_KEY, value:a.cursor, updatedAt:now});
    await ctx.db.patch(lease._id, {updatedAt:now});
    if (a.recover) await ctx.scheduler.runAfter(0, internal.connections.sync.recoverPage, {cursor:null});
  },
});

const removal = {
  creatorId:v.id("creators"), generation:v.number(), accountId:v.string(), postId:v.string(),
};
type Removal = {creatorId:Id<"creators">; generation:number; accountId:string; postId:string};
type Cleanup = Removal & {ids:Id<"ownPosts">[]};

async function cleanRemoved(ctx: MutationCtx, a: Cleanup) {
  let batch = 100;
  for (const ownPostId of a.ids) {
    const reads = await ctx.db.query("ownPostReads").withIndex("by_post", q =>
      q.eq("creatorId", a.creatorId).eq("ownPostId", ownPostId)).take(batch);
    for (const r of reads) await ctx.db.delete(r._id);
    batch -= reads.length;
    if (!batch) break;
  }
  if (batch) {
    const comments = await ctx.db.query("postComments").withIndex("by_creator_post", q =>
      q.eq("creatorId", a.creatorId).eq("platformPostId", a.postId))
      .filter(q => q.and(q.eq(q.field("platform"),"tiktok"), q.eq(q.field("accountId"),a.accountId))).take(batch);
    for (const r of comments) await ctx.db.delete(r._id);
    batch -= comments.length;
  }
  if (!batch) await ctx.scheduler.runAfter(0,internal.connections.sync.cleanupRemoved,a);
}

export const cleanupRemoved = internalMutation({
  args:{...removal,ids:v.array(v.id("ownPosts"))},
  handler: async (ctx,a):Promise<void> => {
    // Only the exact deleted row IDs, provider account and native post from
    // the original authenticated removal. No new account rows are targeted.
    await cleanRemoved(ctx, a);
  },
});

export const removePost = internalMutation({
  args: {...removal, lease:v.number()},
  handler: async (ctx,a):Promise<boolean> => {
    await requireLease(ctx, a.lease);
    const conn = await connectionFor(ctx, a.creatorId);
    const grant = granted(conn, await ctx.db.get(a.creatorId));
    if (!conn || !grant?.username || grant.accountId !== a.accountId ||
        grant.generation !== a.generation || !/^\d{1,32}$/.test(a.postId)) return false;
    const rows = await ctx.db.query("ownPosts").withIndex("by_creator_post", q =>
      q.eq("creatorId",a.creatorId).eq("platform","tiktok").eq("postId",a.postId)).take(10);
    if (rows.some(p => (p.connected?.accountId && p.connected.accountId !== a.accountId) ||
        (p.url && (postIdFromUrl(p.url) !== a.postId || handleOf(p.url.match(/\/@([^/]+)\//)?.[1]) !== grant.username)))) return false;
    const now = Date.now();
    const tombstones = (conn.zernioRemovedPosts ?? []).filter(p => p.postId !== a.postId && p.at >= now - REMOVAL_RETENTION_MS);
    await ctx.db.patch(conn._id,{zernioRemovedPosts:[...tombstones.slice(-511),{postId:a.postId,at:now}]});
    const ids = rows.filter(p => p.source === "scrape" || p.source === "zernio").map(p => p._id);
    if (ids.length) await clearTikTokEvidence(ctx, a.creatorId, ids);
    for (const p of rows) {
      if (ids.includes(p._id)) await ctx.db.delete(p._id);
      else if (p.connected) await ctx.db.patch(p._id,{connected:undefined, reachMultiple:undefined, history:undefined});
    }
    const { creatorId, generation, accountId, postId } = a;
    await cleanRemoved(ctx,{creatorId, generation, accountId, postId, ids});
    return true;
  },
});

/** Pure: Zernio refused the delta cursor as too old (a 400 that says to re-bootstrap). */
export function cursorExpired(e: unknown): boolean {
  const m = e instanceof ZernioError ? `${e.status} ${e.body}` : e instanceof Error ? e.message : String(e);
  return /\b400\b/.test(m) && /retention window|re-?bootstrap|cursor is (older|invalid|expired)/i.test(m);
}

type FeedPage = {data: Array<Record<string, unknown>>; nextCursor:string; hasMore:boolean};

/** Current AnalyticsDeltaEntry is flat. Its postId is the vendor ID and
 * platformPostId is TikTok's native ID. The older nested shape is supported
 * only with an explicit account match and per-destination attribution. */
export function feedRow(item: Record<string, unknown>, owner: Owner): {row:ZernioPostRow; deleted:boolean} | null {
  if (item.profileId != null && item.profileId !== owner.profileId) return null;
  if ("metrics" in item || "isDeleted" in item) {
    if (item.platform !== "tiktok" || item.accountId !== owner.accountId || !owner.profileId ||
        item.profileId !== owner.profileId || typeof item.platformPostId !== "string" ||
        !/^\d{1,32}$/.test(item.platformPostId) || typeof item.postId !== "string" || !item.postId ||
        typeof item.isDeleted !== "boolean" || typeof item.syncedAt !== "string" ||
        !Number.isFinite(Date.parse(item.syncedAt)) || Date.parse(item.syncedAt) <= 0 || Date.parse(item.syncedAt) > Date.now()) return null;
    if (!item.isDeleted && (!item.metrics || typeof item.metrics !== "object" || Array.isArray(item.metrics))) return null;
    const url = item.platformPostUrl;
    if (url != null && (typeof url !== "string" || postIdFromUrl(url) !== item.platformPostId ||
        handleOf(url.match(/\/@([^/]+)\//)?.[1]) !== owner.username)) return null;
    return { deleted:item.isDeleted, row:{
      _id:item.postId, accountId:owner.accountId, profileId:owner.profileId, platform:"tiktok",
      platformPostId:item.platformPostId, platformPostUrl:typeof url === "string" ? url : null,
      publishedAt:typeof item.publishedAt === "string" ? item.publishedAt : null, syncedAt:item.syncedAt,
      analytics:{...item.metrics as Record<string,unknown>, lastUpdated:item.syncedAt},
      content:typeof item.content === "string" ? item.content : undefined,
    }};
  }
  const row = accountRow((item.post ?? item) as ZernioPostRow, owner.accountId, owner.profileId);
  return row ? {row, deleted:false} : null;
}

function validFeed(page: FeedPage): boolean {
  return !!page && Array.isArray(page.data) && typeof page.nextCursor === "string" &&
    page.nextCursor.trim().length > 0 && page.nextCursor.length < 8_192 && typeof page.hasMore === "boolean";
}

/** Process absolute snapshots in the feed's order. A malformed page or a
 * failed write leaves the previous cursor intact so the next pull replays it. */
export const delta = internalAction({
  args: {},
  handler: async (ctx): Promise<{ pages: number; rows: number; written: number; skipped: number }> => {
    const claim = await ctx.runMutation(internal.connections.sync.claimDelta, {});
    let pages = 0, rows = 0, written = 0, skipped = 0;
    if (!claim) return {pages, rows, written, skipped};
    let cur = claim.cursor, resume = false;
    const touched = new Set<Id<"creators">>();
    const owners = new Map<string,Owner|null>();
    const requested = new Set<Id<"creators">>();
    try {
      const c = client();
      for (;;) {
        let page: FeedPage, recover = false;
        try {
          page = await c.request<FeedPage>("/api/v1/analytics/delta", {query:cur ? {cursor:cur} : {}});
        } catch (e) {
          if (!cur || !cursorExpired(e)) throw e;
          page = await c.request<FeedPage>("/api/v1/analytics/delta");
          recover = true;
        }
        if (!validFeed(page)) throw new Error("Invalid feed page");
        pages++;
        for (const item of page.data) {
          rows++;
          if (!item || typeof item !== "object" || Array.isArray(item)) { skipped++; continue; }
          const source = (item.post ?? item) as ZernioPostRow;
          const targets = new Set<string>();
          if (typeof item.accountId === "string") targets.add(item.accountId);
          else if (typeof source.accountId === "string") targets.add(source.accountId);
          else if (Array.isArray(source.platforms)) {
            for (const dest of source.platforms) if (typeof dest?.accountId === "string") targets.add(dest.accountId);
          }
          let accepted = false;
          for (const accountId of targets) {
            if (!/^[a-zA-Z0-9_-]{1,160}$/.test(accountId)) continue;
            const profileId = typeof item.profileId === "string" ? item.profileId : undefined;
            const lookup = JSON.stringify([accountId,profileId]);
            if (!owners.has(lookup)) owners.set(lookup, await ctx.runQuery(internal.connections.sync.accountOwner, {accountId,profileId}));
            const owner = owners.get(lookup);
            if (!owner) continue;
            const entry = feedRow(item, owner);
            if (!entry) continue;
            const scope = {creatorId:owner.creatorId, accountId, generation:owner.generation, lease:claim.lease};
            if (entry.deleted) {
              if (await ctx.runMutation(internal.connections.sync.removePost, {...scope, postId:entry.row.platformPostId!})) {
                touched.add(owner.creatorId);
                accepted = true;
              }
              continue;
            }
            const connected = normalizeConnected(entry.row);
            if (!connected || connected.platform !== owner.platform || !connected.postId ||
                connected.syncStatus !== "synced" || (connected.views === null && connected.reach === null)) continue;
            const result = await ctx.runMutation(internal.connections.sync.upsert, {
              ...scope, connected, caption:typeof entry.row.content === "string" ? entry.row.content : "",
            });
            if (!result) continue;
            if ("missing" in result) {
              // A delta has no permalink or media type. Fetch the account's
              // actual catalogue once per drain, never invent a video URL.
              if (!recover && !requested.has(owner.creatorId)) {
                await ctx.scheduler.runAfter(5_000 + requested.size * 1_000, internal.connections.sync.bootstrap, {
                  creatorId:owner.creatorId, generation:owner.generation,
                });
                requested.add(owner.creatorId);
              }
              continue;
            }
            touched.add(owner.creatorId);
            accepted = true;
          }
          if (accepted) written++; else skipped++;
        }
        await ctx.runMutation(internal.connections.sync.commitDelta, {
          lease:claim.lease, previous:cur, cursor:page.nextCursor, recover,
        });
        if (recover) await ctx.runMutation(internal.connections.zernio.recordHealth, {
          check:"delta_rebootstrap", ok:true, detail:"Expired cursor replaced and baseline reload scheduled",
        });
        cur = page.nextCursor;
        if (!page.hasMore) break;
        if (pages >= 20) { resume = true; break; }
      }
      await ctx.runMutation(internal.connections.zernio.recordHealth, {
        check: "delta", ok: true, detail: String(written) + " written, " + skipped + " skipped over " + pages + " pages",
      });
    } catch (e) {
      await ctx.runMutation(internal.connections.zernio.recordHealth, {
        check: "delta", ok: false, detail: e instanceof ZernioError ? e.message : "Feed interrupted. Retry from the last complete page.",
      });
    } finally {
      await ctx.runMutation(internal.connections.sync.releaseDelta, {lease:claim.lease, resume});
    }
    for (const creatorId of touched) {
      try {
        await ctx.runMutation(internal.onboarding.ingest.computeMultiples, { creatorId });
        await ctx.runMutation(internal.scout.readback.writeWins, { creatorId, now: Date.now() });
      } catch {
        await ctx.runMutation(internal.connections.zernio.recordHealth, {check:"delta_wins", ok:false, detail:"Could not refresh comparisons"});
      }
    }
    return { pages, rows, written, skipped };
  },
});

// -------------------------------------------------------------- followers

export const writeSnapshot = internalMutation({
  args: { creatorId:v.id("creators"), platform:v.string(), accountId:v.string(), day:v.string(), followers:v.number(), generation:v.optional(v.number()), expectedHandle:v.optional(v.string()) },
  handler: async (ctx, a): Promise<boolean> => {
    if (a.platform !== "tiktok" || !Number.isSafeInteger(a.followers) || a.followers < 0 || !/^\d{4}-\d\d-\d\d$/.test(a.day) ||
        !Number.isFinite(Date.parse(a.day)) || new Date(Date.parse(a.day)).toISOString().slice(0,10) !== a.day ||
        a.day > new Date(Date.now()).toISOString().slice(0,10)) return false;
    if (a.expectedHandle) {
      const owner = await ctx.db.get(a.creatorId);
      if (!owner || owner.plan.status === "deleting" || handleOf(owner.handles.tiktok) !== a.expectedHandle) return false;
    }
    const publicRead = a.expectedHandle && a.accountId === `public:tiktok:${a.expectedHandle}`;
    if (!publicRead && !await stillGranted(ctx, a)) return false;
    const existing = ((await ctx.db.query("followerSnapshots").withIndex("by_creator_day", (q) => q.eq("creatorId", a.creatorId).eq("day", a.day)).collect()) as Doc<"followerSnapshots">[]).find((r) => r.accountId === a.accountId);
    const at = Math.min(Date.now(),Date.parse(a.day) + 86_400_000 - 1);
    if (existing) await ctx.db.patch(existing._id, { followers: a.followers, at });
    else await ctx.db.insert("followerSnapshots", { creatorId: a.creatorId, platform: a.platform, accountId: a.accountId, day: a.day, followers: a.followers, at });
    return true;
  },
});

/**
 * Their follower count, live, right before something a brand will see (2026-10-13: a kit said 134 when she had
 * 140). The daily snapshot can trail by a day or more; this reads their public TikTok profile now and records
 * today's number on the same row the daily job uses (their connected account), so the kit shows it.
 */
export const refreshFollowers = internalAction({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ ok: boolean; followers?: number; reason?: string }> => {
    const h = await ctx.runQuery(internal.onboarding.ingest.creatorHandles, { creatorId: a.creatorId });
    const handle = handleOf(h?.handles.tiktok);
    if (!handle) return { ok: false, reason: "no TikTok handle" };
    let followers: number | null = null;
    try {
      const r = await ctx.runAction(internal.reads.read.read, { kind: "profile", params: { platform: "tiktok", handle }, creatorId: a.creatorId, force: true });
      const n = (r.value as { followerCount?: unknown } | null)?.followerCount;
      followers = typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : null;
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? clip(e.message, 120) : "read failed" };
    }
    if (followers === null) return { ok: false, reason: "no follower count" };
    const [acct] = await ctx.runQuery(internal.connections.insightsSync.state, a);
    const day = new Date(Date.now()).toISOString().slice(0, 10);
    const ok = await ctx.runMutation(internal.connections.sync.writeSnapshot, {
      creatorId:a.creatorId, platform:"tiktok", accountId:acct?.accountId ?? `public:tiktok:${handle}`,
      generation:acct?.generation, expectedHandle:handle, day, followers,
    });
    return ok ? {ok:true, followers} : {ok:false, reason:"Account changed"};
  },
});

type ConnectedCreator = { creatorId: Id<"creators">; accounts: Grant[] };

/** One page of connected Zernio creators (index on provider + status; S0: no silent thousand-row cap). */
export const connectedCreators = internalQuery({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, a): Promise<{ page: ConnectedCreator[]; isDone: boolean; continueCursor: string }> => {
    const res = await ctx.db.query("connections").withIndex("by_provider", (q) => q.eq("provider", "zernio").eq("status", "connected")).paginate({ cursor: a.cursor ?? null, numItems: OWNERS_PAGE });
    const page: ConnectedCreator[] = [];
    for (const conn of res.page) {
      const grant = granted(conn, await ctx.db.get(conn.creatorId));
      if (grant) page.push({creatorId:conn.creatorId, accounts:[grant]});
    }
    return {page, isDone:res.isDone, continueCursor:res.continueCursor};
  },
});

export async function allConnectedCreators(ctx: Pick<ActionCtx, "runQuery">): Promise<ConnectedCreator[]> {
  const all: ConnectedCreator[] = [];
  let cursor: string | null = null;
  for (let pages = 0; pages < 500; pages++) {
    const r: { page: ConnectedCreator[]; isDone: boolean; continueCursor: string } = await ctx.runQuery(internal.connections.sync.connectedCreators, { cursor });
    all.push(...r.page);
    if (r.isDone) break;
    cursor = r.continueCursor;
  }
  return all;
}

/** Daily: today's follower count per connected account. */
export const followers = internalAction({
  args: {},
  handler: async (ctx): Promise<{ creators: number; snapshots: number }> => {
    const c = client();
    const all = await allConnectedCreators(ctx);
    const day = new Date(Date.now()).toISOString().slice(0, 10);
    let snapshots = 0;
    for (const cr of all) {
      if (cr.accounts.length === 0) continue;
      try {
        const res = await c.request<{ accounts?: Array<{ _id?: string; platform?: string; currentFollowers?: number }> }>("/api/v1/accounts/follower-stats", { query: { accountIds: cr.accounts.map((x) => x.accountId).join(",") } });
        for (const acc of res.accounts ?? []) {
          if (!acc._id || typeof acc.currentFollowers !== "number") continue;
          const grant = cr.accounts.find(x => x.accountId === acc._id && x.platform === acc.platform);
          if (grant && await ctx.runMutation(internal.connections.sync.writeSnapshot, {
            creatorId:cr.creatorId, platform:grant.platform, accountId:grant.accountId, generation:grant.generation,
            day, followers:acc.currentFollowers,
          })) snapshots++;
        }
      } catch (e) {
        await ctx.runMutation(internal.connections.zernio.recordHealth, { check: "followers", ok: false, detail: e instanceof Error ? clip(e.message, 200) : "followers failed" });
      }
    }
    return { creators: all.length, snapshots };
  },
});
