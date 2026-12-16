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

import { platformOn } from "../config/platforms";
import { v } from "convex/values";
import { appendHistory } from "../core/normal";
import { entitlementsFor, accountsWithinPlan } from "../billing/tiers";
import { internalAction, internalQuery, type ActionCtx } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { zernioClient } from "../integrations/zernio/index";
import { normalizeConnected, postIdFromUrl, type Connected, type ZernioPostRow } from "./analytics";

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
 * Write one connected row onto its own-post, or create the own-post when scraping never saw
 * it (an account that only exists connected). Connected counters also refresh the public
 * `metrics` when they are newer, because the owner's number is the true one.
 */
export const upsert = internalMutation({
  args: { creatorId: v.id("creators"), connected: v.any(), caption: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ ownPostId: Id<"ownPosts">; created: boolean }> => {
    const c = a.connected as Connected;
    const rows = (await ctx.db.query("ownPosts").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).order("desc").take(200)) as Doc<"ownPosts">[];
    const match = matchOwnPost(rows, c);
    const normal = normalReach(rows.filter((r) => r._id !== match?._id && r.platform===c.platform));
    const reachMultiple = match?.promotedAt===undefined && c.reach !== null && normal ? Math.round((c.reach / normal) * 100) / 100 : undefined;
    const connected = { asOf: c.asOf, syncStatus: c.syncStatus, views: c.views, likes: c.likes, comments: c.comments, shares: c.shares, saves: c.saves, impressions: c.impressions, reach: c.reach, clicks: c.clicks, follows: c.follows, avgWatchMs: c.avgWatchMs, totalWatchMs: c.totalWatchMs, skipRatePct: c.skipRatePct, durationSec: c.durationSec, completionRate: c.completionRate ?? null, profileViews: c.profileViews ?? null, viewSources: c.viewSources ?? null, viewerTypes: c.viewerTypes ?? null, viewerCountries: c.viewerCountries ?? null };
    const now = Date.now();
    if (match) {
      const newer = c.asOf !== null && c.asOf >= match.metricsAsOf;
      await ctx.db.patch(match._id, {
        connected,
        reachMultiple,
        ...(newer && c.views !== null ? { history: appendHistory(match.history, { at: c.asOf ?? now, views: c.views }) } : {}),
        ...(newer && c.views !== null ? { metrics: { ...match.metrics, views: c.views, likes: c.likes ?? match.metrics.likes, comments: c.comments ?? match.metrics.comments, shares: c.shares ?? match.metrics.shares, saves: c.saves ?? match.metrics.saves }, metricsAsOf: c.asOf ?? now, source: "zernio" as const } : {}),
      });
      return { ownPostId: match._id, created: false };
    }
    if (!c.postId || !c.url) throw new Error("connected row has no native id or url; cannot create an own-post");
    const caption = (a.caption ?? "").slice(0, 2000);
    const id = await ctx.db.insert("ownPosts", {
      creatorId: a.creatorId,
      platform: c.platform,
      postId: c.postId,
      url: c.url,
      createTime: c.publishedAt ?? now,
      // Zernio reports a duration only on video; an Instagram row without one is a photo or a
      // carousel. TikTok analytics never carry a duration, and TikTok is mostly video.
      contentType: c.durationSec ? "video" : c.platform === "instagram" ? "photo" : "video",
      caption,
      hashtags: Array.from(caption.matchAll(/#([\p{L}\p{N}_]+)/gu)).map((m) => m[1].toLowerCase()).slice(0, 20),
      metrics: { views: c.views ?? 0, likes: c.likes ?? 0, comments: c.comments ?? 0, shares: c.shares ?? 0, saves: c.saves ?? undefined },
      metricsAsOf: c.asOf ?? now,
      history: c.views !== null ? [{ at: c.asOf ?? now, views: c.views }] : [],
      source: "zernio",
      connected,
      ...(reachMultiple !== undefined ? { reachMultiple } : {}),
    });
    return { ownPostId: id, created: true };
  },
});

async function pullAccount(creatorId: Id<"creators">, accountId: string, run: (rows: ZernioPostRow[]) => Promise<void>): Promise<number> {
  const c = client();
  const fromDate = new Date(Date.now() - BOOTSTRAP_DAYS * 86_400_000).toISOString().slice(0, 10);
  let page = 1, total = 0;
  for (;;) {
    const res = await c.request<{ posts?: ZernioPostRow[]; pagination?: { pages?: number } }>("/api/v1/analytics", { query: { accountId, fromDate, page, limit: PAGE } });
    const posts = res.posts ?? [];
    await run(posts);
    total += posts.length;
    if (posts.length < PAGE || page >= (res.pagination?.pages ?? 1)) break;
    page++;
  }
  return total;
}

/** Once per connection (and on demand): ninety days of every connected account. */
export const bootstrap = internalAction({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ accounts: number; rows: number; written: number; created: number; detail?: string }> => {
    const conn = await ctx.runQuery(internal.connections.zernio.connection, { creatorId: a.creatorId });
    const cap = await ctx.runQuery(internal.connections.sync.accountCap, { creatorId: a.creatorId });
    // §26: only the accounts within the plan are read; an account past the cap produces no rows.
    const accounts = accountsWithinPlan(conn?.zernioAccounts ?? [], cap).filter((x) => x.canFetchAnalytics && !x.needsReconnect);
    if (!conn?.zernioProfileId || accounts.length === 0) return { accounts: 0, rows: 0, written: 0, created: 0, detail: "no connected account with analytics access" };
    let rows = 0, written = 0, created = 0;
    try {
      for (const acc of accounts) {
        rows += await pullAccount(a.creatorId, acc.accountId, async (posts) => {
          for (const p of posts) {
            const c = normalizeConnected(p);
            if (!c) continue;
            const r = await ctx.runMutation(internal.connections.sync.upsert, { creatorId: a.creatorId, connected: c, caption: p.content ?? "" });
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

/**
 * Which creator owns a Zernio account id. Streams the Zernio connections by index (S0 fleet scale:
 * this was a `take(1000)` over the whole table, so the 1,001st connection's rows were never written).
 */
export const creatorForAccount = internalQuery({
  args: { accountId: v.string() },
  handler: async (ctx, a): Promise<Id<"creators"> | null> => {
    let conn: Doc<"connections"> | null = null;
    for await (const c of ctx.db.query("connections").withIndex("by_provider", (q) => q.eq("provider", "zernio"))) {
      if ((c.zernioAccounts ?? []).some((x) => x.accountId === a.accountId)) { conn = c as Doc<"connections">; break; }
    }
    if (!conn) return null;
    // §26: an account past the plan's cap is nobody's; its rows are never written.
    const creator = (await ctx.db.get(conn.creatorId)) as Doc<"creators"> | null;
    if (!creator) return null;
    return accountsWithinPlan(conn.zernioAccounts ?? [], entitlementsFor(creator.plan).accounts).some((x) => x.accountId === a.accountId) ? conn.creatorId : null;
  },
});

export const OWNERS_PAGE = 200;

/** One page of Zernio connections as account → creator, only accounts within each plan (§26). */
export const accountOwnersPage = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, a): Promise<{ owners: Array<{ accountId: string; creatorId: Id<"creators"> }>; isDone: boolean; continueCursor: string }> => {
    const res = await ctx.db.query("connections").withIndex("by_provider", (q) => q.eq("provider", "zernio")).paginate({ cursor: a.cursor, numItems: OWNERS_PAGE });
    const owners: Array<{ accountId: string; creatorId: Id<"creators"> }> = [];
    for (const conn of res.page as Doc<"connections">[]) {
      const creator = (await ctx.db.get(conn.creatorId)) as Doc<"creators"> | null;
      if (!creator) continue;
      for (const x of accountsWithinPlan(conn.zernioAccounts ?? [], entitlementsFor(creator.plan).accounts)) owners.push({ accountId: x.accountId, creatorId: conn.creatorId });
    }
    return { owners, isDone: res.isDone, continueCursor: res.continueCursor };
  },
});

/** Every page into one map, built once per delta run instead of one table scan per row. */
async function accountOwners(ctx: Pick<ActionCtx, "runQuery">): Promise<Map<string, Id<"creators">[]>> {
  // An account can have more than one owner: a connected sim borrows a real creator's (eval/firstWeek connectedFrom).
  const map = new Map<string, Id<"creators">[]>();
  let cursor: string | null = null;
  for (let pages = 0; pages < 500; pages++) {
    const r: { owners: Array<{ accountId: string; creatorId: Id<"creators"> }>; isDone: boolean; continueCursor: string } = await ctx.runQuery(internal.connections.sync.accountOwnersPage, { cursor });
    for (const o of r.owners) map.set(o.accountId, [...(map.get(o.accountId) ?? []), o.creatorId]);
    if (r.isDone) break;
    cursor = r.continueCursor;
  }
  return map;
}

/** Pure: Zernio refused the delta cursor as too old (a 400 that says to re-bootstrap). */
export function cursorExpired(e: unknown): boolean {
  const m = e instanceof Error ? e.message : String(e);
  return /\b400\b/.test(m) && /retention window|re-?bootstrap|cursor is (older|invalid|expired)/i.test(m);
}

/**
 * Fleet-wide: everything that changed since the cursor, in one stream. The first call
 * (no cursor) is a bootstrap of the feed's position and writes nothing.
 */
export const delta = internalAction({
  args: {},
  handler: async (ctx): Promise<{ pages: number; rows: number; written: number; skipped: number }> => {
    const c = client();
    let cur = await ctx.runQuery(internal.connections.sync.cursor, { key: "zernio:analytics:delta" });
    let pages = 0, rows = 0, written = 0, skipped = 0;
    const touched = new Set<Id<"creators">>();
    let owners: Map<string, Id<"creators">[]> | null = null;
    try {
      for (;;) {
        let res: { data?: Array<Record<string, unknown>>; nextCursor?: string; hasMore?: boolean };
        try {
          res = await c.request<{ data?: Array<Record<string, unknown>>; nextCursor?: string; hasMore?: boolean }>("/api/v1/analytics/delta", { query: cur ? { cursor: cur } : {} });
        } catch (e) {
          // Staging, 2026-10-02 → 11-23: the cursor aged past Zernio's retention window and every hourly call was
          // refused, so the feed stopped and the operator got the same alert each day. An expired cursor starts over.
          if (!cur || !cursorExpired(e)) throw e;
          cur = null;
          await ctx.runMutation(internal.connections.sync.setCursor, { key: "zernio:analytics:delta", value: "" });
          await ctx.runMutation(internal.connections.zernio.recordHealth, { check: "delta_rebootstrap", ok: true, detail: "cursor expired; started the feed over" });
          continue;
        }
        pages++;
        for (const item of res.data ?? []) {
          rows++;
          // A delta item is a post row (per the spec); anything else is logged, not guessed at.
          const row = (item.post ?? item) as ZernioPostRow;
          const conn = normalizeConnected(row);
          const accountId = String((row.platforms?.[0]?.accountId ?? (item as { accountId?: string }).accountId) ?? "");
          owners ??= await accountOwners(ctx);
          const ids = accountId ? owners.get(accountId) ?? [] : [];
          if (!conn || !ids.length) { skipped++; continue; }
          for (const creatorId of ids) {
            await ctx.runMutation(internal.connections.sync.upsert, { creatorId, connected: conn, caption: row.content ?? "" });
            touched.add(creatorId);
          }
          written++;
        }
        if (res.nextCursor) { cur = res.nextCursor; await ctx.runMutation(internal.connections.sync.setCursor, { key: "zernio:analytics:delta", value: res.nextCursor }); }
        if (!res.hasMore || !res.nextCursor) break;
        if (pages >= 20) break; // a bound, never a loop
      }
      await ctx.runMutation(internal.connections.zernio.recordHealth, { check: "delta", ok: true, detail: `${written} written, ${skipped} skipped over ${pages} pages` });
    } catch (e) {
      await ctx.runMutation(internal.connections.zernio.recordHealth, { check: "delta", ok: false, detail: e instanceof Error ? clip(e.message, 200) : "delta failed" });
    }
    // B1: a connected post that pops is noticed within the hour, not at the next readback.
    for (const creatorId of touched) {
      try {
        await ctx.runMutation(internal.onboarding.ingest.computeMultiples, { creatorId });
        await ctx.runMutation(internal.scout.readback.writeWins, { creatorId, now: Date.now() });
      } catch (e) {
        console.error(`[zernio delta] wins for ${creatorId}: ${e instanceof Error ? clip(e.message, 120) : "failed"}`);
      }
    }
    return { pages, rows, written, skipped };
  },
});

// -------------------------------------------------------------- followers

export const writeSnapshot = internalMutation({
  args: { creatorId: v.id("creators"), platform: v.string(), accountId: v.string(), day: v.string(), followers: v.number() },
  handler: async (ctx, a): Promise<null> => {
    const existing = ((await ctx.db.query("followerSnapshots").withIndex("by_creator_day", (q) => q.eq("creatorId", a.creatorId).eq("day", a.day)).collect()) as Doc<"followerSnapshots">[]).find((r) => r.accountId === a.accountId);
    if (existing) await ctx.db.patch(existing._id, { followers: a.followers, at: Date.now() });
    else await ctx.db.insert("followerSnapshots", { creatorId: a.creatorId, platform: a.platform, accountId: a.accountId, day: a.day, followers: a.followers, at: Date.now() });
    return null;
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
    const handle = h?.handles.tiktok;
    if (!handle) return { ok: false, reason: "no TikTok handle" };
    let followers: number | null = null;
    try {
      const r = await ctx.runAction(internal.reads.read.read, { kind: "profile", params: { platform: "tiktok", handle }, creatorId: a.creatorId, force: true });
      const n = (r.value as { followerCount?: unknown } | null)?.followerCount;
      followers = typeof n === "number" && n > 0 ? n : null;
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? clip(e.message, 120) : "read failed" };
    }
    if (followers === null) return { ok: false, reason: "no follower count" };
    const conn = await ctx.runQuery(internal.connections.zernio.connection, { creatorId: a.creatorId });
    const acct = (conn?.zernioAccounts ?? []).find((x: { platform: string }) => x.platform === "tiktok") as { accountId: string } | undefined;
    const day = new Date().toISOString().slice(0, 10);
    await ctx.runMutation(internal.connections.sync.writeSnapshot, { creatorId: a.creatorId, platform: "tiktok", accountId: acct?.accountId ?? `public:tiktok:${handle}`, day, followers });
    return { ok: true, followers };
  },
});

type ConnectedCreator = { creatorId: Id<"creators">; accounts: Array<{ accountId: string; platform: string }> };

/** One page of connected Zernio creators (index on provider + status; S0: no silent thousand-row cap). */
export const connectedCreators = internalQuery({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, a): Promise<{ page: ConnectedCreator[]; isDone: boolean; continueCursor: string }> => {
    const res = await ctx.db.query("connections").withIndex("by_provider", (q) => q.eq("provider", "zernio").eq("status", "connected")).paginate({ cursor: a.cursor ?? null, numItems: OWNERS_PAGE });
    return {
      page: (res.page as Doc<"connections">[]).map((c) => ({ creatorId: c.creatorId, accounts: (c.zernioAccounts ?? []).filter((x) => x.canFetchAnalytics && platformOn(x.platform)).map((x) => ({ accountId: x.accountId, platform: x.platform })) })),
      isDone: res.isDone,
      continueCursor: res.continueCursor,
    };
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
    const day = new Date().toISOString().slice(0, 10);
    let snapshots = 0;
    for (const cr of all) {
      if (cr.accounts.length === 0) continue;
      try {
        const res = await c.request<{ accounts?: Array<{ _id?: string; platform?: string; currentFollowers?: number }> }>("/api/v1/accounts/follower-stats", { query: { accountIds: cr.accounts.map((x) => x.accountId).join(",") } });
        for (const acc of res.accounts ?? []) {
          if (!acc._id || typeof acc.currentFollowers !== "number") continue;
          await ctx.runMutation(internal.connections.sync.writeSnapshot, { creatorId: cr.creatorId, platform: String(acc.platform ?? ""), accountId: acc._id, day, followers: acc.currentFollowers });
          snapshots++;
        }
      } catch (e) {
        await ctx.runMutation(internal.connections.zernio.recordHealth, { check: "followers", ok: false, detail: e instanceof Error ? clip(e.message, 200) : "followers failed" });
      }
    }
    return { creators: all.length, snapshots };
  },
});
