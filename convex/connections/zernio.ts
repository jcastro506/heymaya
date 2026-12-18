import { clip } from "../lib/clip";
/**
 * Own-account connections through Zernio (plan §6 Sprint 4, §12, §16.5 step 3).
 * One Zernio profile per creator, persisted on the connections row the moment it is
 * created, so an account can never land on the Default profile. The OAuth kickoff
 * is Zernio's; the webhook (account.connected / account.disconnected) is the
 * authoritative path for attach and detach, and a reconcile after the redirect
 * covers a missed delivery. Analytics are probed into vendorHealth before any
 * product code depends on their shape. Publishing does not exist here.
 */

import { accessFor, connectionFor, granted, handleOf, pinnedId, simulated } from "./access";
import { clearTikTokEvidence } from "../taste/separation";
import { platformOn } from "../config/platforms";
import { v } from "convex/values";
import { entitlementsFor } from "../billing/tiers";
import { action, httpAction, internalAction, internalQuery, query, type ActionCtx, type MutationCtx } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { creatorForIdentity } from "../core/identity";
import { storeWebhookComment } from "./comments";
import { accountsHealth, connectUrl, onlyOptionalMissing, createProfile, deleteAccount, deleteProfile, listAccounts, postAnalytics, verifySignature, zernioClient, ZERNIO_SIGNATURE_HEADER, ZernioError, subscribeWebhook, listWebhooks, type ZernioAccount } from "../integrations/zernio";

function client() {
  return zernioClient(process.env.ZERNIO_API_KEY ?? "");
}

/** Still takes "instagram" so an older app build gets a plain refusal instead of a validator error. */
const PLATFORM = v.union(v.literal("tiktok"), v.literal("instagram"));

export const connection = internalQuery({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<Doc<"connections"> | null> =>
    (await ctx.db.query("connections").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId).eq("provider", "zernio")).first()) as Doc<"connections"> | null,
});

export const byProfile = internalQuery({
  args: { zernioProfileId: v.string() },
  handler: async (ctx, a): Promise<Doc<"connections"> | null> => {
    const matches = await ctx.db.query("connections").withIndex("by_zernio_profile", q => q.eq("zernioProfileId", a.zernioProfileId)).take(3);
    if (matches.length > 2) return null;
    const real = [];
    for (const row of matches) if (!simulated(await ctx.db.get(row.creatorId))) real.push(row);
    return real.length === 1 ? real[0] : null;
  },
});

export const unclaimedProfile = internalQuery({
  args: { profile: v.string() },
  handler: async (ctx, a) => !(await ctx.db.query("connections").withIndex("by_zernio_profile", q => q.eq("zernioProfileId", a.profile)).first()),
});

export const meForConnect = internalQuery({
  args: {},
  handler: async (ctx): Promise<{ creatorId: Id<"creators">; plan: string; label: string; accountCap: number; connectedAccounts: number } | null> => {
    const c = await creatorForIdentity(ctx);
    if (!c || simulated(c)) return null;
    const conn = (await ctx.db.query("connections").withIndex("by_creator", (q) => q.eq("creatorId", c._id).eq("provider", "zernio")).first()) as Doc<"connections"> | null;
    return { creatorId: c._id, plan: c.plan.status, label: c.handles.tiktok ?? c.email, accountCap: entitlementsFor(c.plan).accounts, connectedAccounts: (conn?.zernioAccounts ?? []).filter((x) => platformOn(x.platform)).length };
  },
});

/** A profile belongs to one creator and cannot be swapped by a late kickoff response. */
export const ensureProfileRow = internalMutation({
  args: { creatorId: v.id("creators"), zernioProfileId: v.string(), expected: v.optional(v.union(v.number(), v.null())) },
  handler: async (ctx, a): Promise<Id<"connections"> | null> => {
    const creator = await ctx.db.get(a.creatorId);
    const existing = await connectionFor(ctx, a.creatorId);
    if (!creator || simulated(creator) || creator.plan.status === "deleting" || existing?.zernioCleanupPending ||
        (a.expected !== undefined && a.expected !== (existing?.updatedAt ?? null))) return null;
    if (existing?.zernioProfileId) return existing.zernioProfileId === a.zernioProfileId ? existing._id : null;
    const taken = await ctx.db.query("connections").withIndex("by_zernio_profile", q => q.eq("zernioProfileId", a.zernioProfileId)).first();
    if (taken) return null;
    const now = stamp(existing);
    const row = { status: "attention" as const, zernioGeneration: now, zernioProfileId: a.zernioProfileId,
      zernioAccounts: [], detail: "Waiting for TikTok to confirm your account.", updatedAt: now };
    if (existing) {
      await ctx.db.patch(existing._id, { ...row, historyRequestedAt: undefined, lastSyncedAt: undefined, zernioAccountId: undefined });
      return existing._id;
    }
    return await ctx.db.insert("connections", { creatorId: a.creatorId, provider: "zernio", ...row });
  },
});

function stamp(conn: Doc<"connections"> | null) {
  // Never let two changes under the same millisecond share an authorization epoch.
  return Math.max(Date.now(), (conn?.updatedAt ?? 0) + 1, (conn?.zernioGeneration ?? 0) + 1);
}

async function clearHandle(ctx: MutationCtx, creator: Doc<"creators">) {
  const handles = { ...creator.handles };
  delete handles.tiktok;
  const accountTypes = creator.accountTypes && { ...creator.accountTypes };
  if (accountTypes) delete accountTypes.tiktok;
  await ctx.db.patch(creator._id, { handles, accountTypes, ownership: "unverified", kitLink: undefined, updatedAt: Date.now() });
  const kit = await ctx.db.query("mediaKits").withIndex("by_creator", q => q.eq("creatorId", creator._id)).first();
  if (kit) await ctx.db.patch(kit._id, { tiktokAudience: undefined, showAudience: undefined, photoCheck: undefined, photoUpload: undefined, updatedAt: Date.now() });
}

/** A transfer releases the old reader. A late webhook from the former profile must not take it back. */
async function releaseHandle(ctx: MutationCtx, holder: Doc<"creators">, username: string, accountId: string) {
  if (simulated(holder)) return;
  const conn = await connectionFor(ctx, holder._id);
  await clearHandle(ctx, holder);
  if (!conn || conn.zernioCleanupPending || !conn.zernioAccounts?.some(x => x.accountId === accountId || handleOf(x.username) === username)) return;
  const left = conn.zernioAccounts.filter(x => x.accountId !== accountId && handleOf(x.username) !== username);
  const generation = stamp(conn);
  await ctx.db.patch(conn._id, {
    zernioAccounts: left, zernioAccountId: undefined, zernioCleanupPending: true, zernioCleanupImported:true, zernioGeneration: generation,
    status: left.length ? conn.status : "attention", detail: "This TikTok moved to another Maya account. Finish disconnecting before reconnecting.",
    historyRequestedAt: undefined, lastSyncedAt: undefined, updatedAt: generation,
  });
  // Only the old local copy. Never call DELETE on an account transferred to someone else.
  await clearTikTokEvidence(ctx, holder._id);
  await ctx.scheduler.runAfter(0, internal.connections.zernio.clearImported, {creatorId: holder._id, generation});
}

const READ_FAILURE = "I couldn't check TikTok. Try again in a moment.";
type Listed = NonNullable<Doc<"connections">["zernioAccounts"]>[number];

/** The connection has one TikTok identity, even when the vendor lists several. */
export const applyAccounts = internalMutation({
  args: {
    creatorId: v.id("creators"),
    accounts: v.array(v.object({ accountId: v.string(), platform: v.string(), username: v.union(v.string(), v.null()), needsReconnect: v.boolean(), canFetchAnalytics: v.boolean() })),
    expectedProfile: v.optional(v.string()), expected: v.optional(v.number()), unreadable: v.optional(v.boolean()),
  },
  handler: async (ctx, a): Promise<{status: Doc<"connections">["status"]; backfill: boolean}> => {
    const conn = await connectionFor(ctx, a.creatorId);
    const creator = await ctx.db.get(a.creatorId);
    if (!creator || simulated(creator) || creator.plan.status === "deleting" || !conn?.zernioProfileId || conn.status === "disconnected" || conn.zernioCleanupPending ||
        (a.expectedProfile !== undefined && a.expectedProfile !== conn.zernioProfileId) ||
        (a.expected !== undefined && conn.updatedAt !== a.expected)) {
      return {status: conn?.status ?? "disconnected", backfill: false};
    }
    const now = stamp(conn);
    const pinned = pinnedId(conn);
    if (a.unreadable) {
      // Leave the last confirmed time untouched and suspend new reads until health is known.
      const status = conn.status === "needs_reconnect" ? conn.status : "attention";
      await ctx.db.patch(conn._id, { status, detail: READ_FAILURE, zernioGeneration: now, updatedAt: now });
      return {status, backfill: false};
    }
    const listed: Listed[] = a.accounts.filter(x => x.platform === "tiktok" && x.accountId).map(x => ({
      accountId: x.accountId, platform: "tiktok", canFetchAnalytics: x.canFetchAnalytics,
      needsReconnect: x.needsReconnect, username: handleOf(x.username),
    }));
    const account = listed.length === 1 ? listed[0] : null;
    const name = account?.username;
    const conflicting = account ? await ctx.db.query("connections").withIndex("by_zernio_account", q => q.eq("zernioAccountId", account.accountId)).take(3) : [];
    let heldElsewhere = false;
    for (const other of conflicting) {
      if (other._id !== conn._id && !simulated(await ctx.db.get(other.creatorId))) heldElsewhere = true;
    }
    // A rejected account must not claim the index used to route its owner's feed.
    const id = heldElsewhere ? pinned : pinned ?? account?.accountId;
    let status: Doc<"connections">["status"] = "attention";
    let detail: string | undefined;
    if (!listed.length) detail = pinned ? "TikTok no longer shows that account. Check again or disconnect." : "Waiting for TikTok to confirm your account.";
    else if (!account || pinned !== undefined && account.accountId !== pinned) detail = "I couldn't confirm a single matching TikTok. Disconnect and choose one account.";
    else if (account.needsReconnect) { status = "needs_reconnect"; detail = "Reconnect the same TikTok to restore access."; }
    else if (!name) detail = "TikTok hasn't confirmed your username yet. Check again.";
    else if (!account.canFetchAnalytics) detail = "TikTok isn't sharing your numbers right now. Check again later.";
    else if (heldElsewhere) detail = "That TikTok is still connected elsewhere. Disconnect it first.";
    else if (!conn.historyRequestedAt && creator.ownership === "verified" && creator.handles.tiktok && name !== handleOf(creator.handles.tiktok)) {
      detail = "That TikTok doesn't match your previous account. Disconnect before switching.";
    } else status = "connected";

    const wasReady = accessFor(conn) === "ready";
    const changed = status !== conn.status || id !== pinned || name !== handleOf(conn.zernioAccounts?.[0]?.username) ||
      !conn.zernioGeneration || !wasReady;
    const generation = changed ? now : conn.zernioGeneration!;
    const backfill = status === "connected" && (!wasReady || !conn.historyRequestedAt || id !== pinned);
    await ctx.db.patch(conn._id, {
      status, detail, zernioAccountId: id, zernioAccounts: heldElsewhere ? [] : listed, zernioGeneration: generation,
      ...(backfill ? {historyRequestedAt: now} : {}), lastSyncedAt: Date.now(), updatedAt: now,
    });
    // A missing scope, ambiguous list, bad username or inactive account never takes a handle.
    if (status !== "connected" || !name || !account) return { status, backfill: false };
    const needsCatalogue = creator.handles.tiktok !== name || creator.ownership !== "verified";
    if (needsCatalogue) {
      const taken = await ctx.db.query("creators").withIndex("by_tiktok", q => q.eq("handles.tiktok", name)).take(10);
      for (const other of taken) if (other._id !== creator._id) await releaseHandle(ctx, other, name, account.accountId);
      await ctx.db.patch(creator._id, {
        handles: {...creator.handles, tiktok: name}, ownership: "verified", kitLink: undefined, updatedAt: now,
      });
      await ctx.runMutation(internal.core.jobs.enqueue, {
        kind: "ingest_catalogue", idempotencyKey: `ingest:${creator._id}:v${creator.dossierVersion}:grant:${generation}`,
        creatorId: creator._id, payloadJson: JSON.stringify({reason: "zernio_connected"}),
      });
    }
    if (backfill) {
      // ingest_catalogue already performs the bootstrap before computing normals.
      if (!needsCatalogue) await ctx.scheduler.runAfter(0, internal.connections.sync.bootstrap, {creatorId: a.creatorId, generation});
      await ctx.scheduler.runAfter(0, internal.connections.insightsSync.syncCreator, {creatorId: a.creatorId, generation});
    }
    return {status, backfill};
  },
});

export const startConnect = action({
  args: { platform: PLATFORM, returnTo: v.optional(v.union(v.literal("onboarding"), v.literal("settings"), v.literal("app"))) },
  handler: async (ctx, a): Promise<{ok:true; url:string} | {ok:false; reason:string}> => {
    const me = await ctx.runQuery(internal.connections.zernio.meForConnect, {});
    if (!me) return {ok:false, reason:"no account"};
    if (!platformOn(a.platform)) return {ok:false, reason:"Maya works with TikTok only right now"};
    if (!["active", "trialing", "comped"].includes(me.plan) || me.accountCap < 1) return {ok:false, reason:"choose a plan before connecting an account"};
    const notReady = {ok:false as const, reason:"TikTok connection is unavailable right now. Try again later."};
    if (!process.env.ZERNIO_API_KEY) return notReady;
    const c = client();
    let conn = await ctx.runQuery(internal.connections.zernio.connection, {creatorId: me.creatorId});
    const state = accessFor(conn);
    if (state === "disconnecting" || state === "ambiguous") return {ok:false, reason:"Finish disconnecting before connecting another TikTok."};
    if (state === "ready") return {ok:false, reason:"your TikTok is already connected"};
    const target = conn && pinnedId(conn);
    if (!target && me.connectedAccounts >= me.accountCap) return {ok:false, reason:"Disconnect the previous TikTok first."};
    try {
      let profileId = conn?.zernioProfileId;
      if (!profileId) {
        profileId = (await createProfile(c, `maya:${me.creatorId}`)).id;
        const saved = await ctx.runMutation(internal.connections.zernio.ensureProfileRow, {
          creatorId: me.creatorId, zernioProfileId: profileId, expected: conn?.updatedAt ?? null,
        });
        if (!saved) {
          if (await ctx.runQuery(internal.connections.zernio.unclaimedProfile, {profile:profileId})) {
            await deleteProfile(c, profileId).catch(() => null);
          }
          return notReady;
        }
        conn = await ctx.runQuery(internal.connections.zernio.connection, {creatorId: me.creatorId});
      }
      if (!conn || conn.zernioProfileId !== profileId || conn.zernioCleanupPending) return notReady;
      const returnUrl = new URL("/o/billing?state=connected&auto=1", process.env.APP_URL ?? "https://hey-maya.ai");
      if (returnUrl.protocol !== "https:" && !["localhost","127.0.0.1"].includes(returnUrl.hostname)) return notReady;
      const {authUrl} = await connectUrl(c, "tiktok", profileId, returnUrl.toString(), target ?? undefined);
      const latest = await ctx.runQuery(internal.connections.zernio.connection, {creatorId: me.creatorId});
      if (!latest || latest.zernioGeneration !== conn.zernioGeneration || latest.zernioProfileId !== profileId || latest.zernioCleanupPending) return notReady;
      return {ok:true, url:authUrl};
    } catch {
      return notReady;
    }
  },
});

/** Read access is per account. A paid add-on by itself proves no grant. */
export function withHealth(row: ZernioAccount, checks: ZernioAccount[]): ZernioAccount {
  const health = checks.find(x => x.accountId === row.accountId && x.platform === row.platform);
  if (!health) throw new Error("Missing account health");
  const user = handleOf(row.username), verified = handleOf(health.username);
  if (user && verified && user !== verified) throw new Error("Inconsistent TikTok username");
  const areas = health.raw.scopeAreas as Record<string, unknown> | undefined;
  const optional = onlyOptionalMissing(health.raw);
  const revoked = row.raw.isActive === false || row.raw.tokenValid === false || !!row.raw.disconnectReason ||
    health.raw.tokenValid === false || !!health.raw.disconnectReason || health.raw.isActive === false;
  const needsReconnect = revoked || areas?.analytics === "missing" ||
    (health.raw.analyticsSupported === true && health.raw.canFetchAnalytics === false) ||
    ((row.needsReconnect || health.needsReconnect) && !optional);
  return {
    ...row, username: user ?? verified ?? null, needsReconnect,
    canFetchAnalytics: !needsReconnect && row.raw.hasAnalyticsAccess !== false && row.raw.canFetchAnalytics !== false &&
      row.canFetchAnalytics && health.canFetchAnalytics && health.raw.canFetchAnalytics === true &&
      health.raw.tokenValid === true && (areas?.analytics === undefined || areas.analytics === "granted"),
  };
}

export async function reconcileFor(ctx: ActionCtx, creatorId: Id<"creators">): Promise<{status:string; accounts:number}> {
  const conn = await ctx.runQuery(internal.connections.zernio.connection, {creatorId});
  if (!conn?.zernioProfileId || conn.zernioCleanupPending || conn.status === "disconnected") return {status:"disconnected", accounts:0};
  const owner = await ctx.runQuery(internal.connections.zernio.byProfile, {zernioProfileId:conn.zernioProfileId});
  if (owner?._id !== conn._id) return {status:"unreadable", accounts:0};
  const expected = {creatorId, expectedProfile: conn.zernioProfileId, expected: conn.updatedAt};
  let rows: ZernioAccount[];
  try {
    const c = client();
    const accounts = (await listAccounts(c, conn.zernioProfileId)).filter(x => x.platform === "tiktok");
    const health = accounts.length ? (await accountsHealth(c, conn.zernioProfileId)).accounts : [];
    rows = accounts.map(x => withHealth(x, health));
  } catch {
    await ctx.runMutation(internal.connections.zernio.applyAccounts, {...expected, accounts:[], unreadable:true});
    return {status:"unreadable", accounts:0};
  }
  const result = await ctx.runMutation(internal.connections.zernio.applyAccounts, {
    ...expected, accounts: rows.map(({accountId, platform, username, needsReconnect, canFetchAnalytics}) => ({
      accountId, platform, username, needsReconnect, canFetchAnalytics,
    })),
  });
  return {status: result.status, accounts: result.status === "disconnected" ? 0 : rows.length};
}

export const reconcile = action({
  args: {},
  handler: async (ctx): Promise<{status:string; accounts:number}> => {
    const me = await ctx.runQuery(internal.connections.zernio.meForConnect, {});
    if (!me) return {status:"no account", accounts:0};
    return await reconcileFor(ctx, me.creatorId);
  },
});

export const status = query({
  args: {},
  handler: async (ctx) => {
    const c = await creatorForIdentity(ctx);
    if (!c) return null;
    const conn = await connectionFor(ctx, c._id);
    let access = accessFor(conn);
    if (access === "ready" && !granted(conn, c)) access = "unavailable";
    const status: Doc<"connections">["status"] = access === "ready" ? "connected" :
      access === "repair" ? "needs_reconnect" : (access === "disconnected" || access === "disconnecting") ? "disconnected" : "attention";
    const accounts = (access === "disconnecting" || access === "disconnected" || access === "ambiguous" ? [] : conn?.zernioAccounts ?? [])
      .filter(x => x.platform === "tiktok").map(x => ({
        accountId: x.accountId, platform: x.platform, username: handleOf(x.username) ?? null,
        needsReconnect: x.needsReconnect, canFetchAnalytics: access === "ready" && x.canFetchAnalytics,
      }));
    return {status, access, cleanupPending: access === "disconnecting", accounts,
      detail: conn?.detail ?? null, lastSyncedAt: conn?.lastSyncedAt ?? null};
  },
});

/** Freeze first. No response, old callback or webhook can restore a connection during removal. */
export const beginDisconnect = internalMutation({
  args: {creatorId: v.id("creators")},
  handler: async (ctx, a): Promise<{generation:number; profile?:string; imported:boolean} | null> => {
    const conn = await connectionFor(ctx, a.creatorId);
    if (!conn || (conn.status === "disconnected" && !conn.zernioProfileId && !conn.zernioCleanupPending)) return null;
    const owner = await ctx.db.get(a.creatorId);
    if (!owner || simulated(owner)) return null;
    const imported = conn.zernioCleanupImported ?? !!(conn.historyRequestedAt || conn.zernioCleanupPending ||
      (conn.status === "connected" && owner.handles.tiktok &&
        conn.zernioAccounts?.some(x => x.platform === "tiktok" && handleOf(x.username) === handleOf(owner.handles.tiktok))));
    if (imported && !conn.zernioCleanupPending) await clearHandle(ctx, owner);
    const generation = conn.zernioCleanupPending && conn.zernioGeneration ? conn.zernioGeneration : stamp(conn);
    await ctx.db.patch(conn._id, {
      status: "disconnected", zernioGeneration: generation, zernioCleanupPending: true, zernioCleanupImported:imported, lastSyncedAt: undefined,
      detail: "Access is off. Finish disconnecting TikTok.", updatedAt: stamp(conn),
    });
    if (imported && !conn.zernioCleanupPending) await clearTikTokEvidence(ctx, owner._id);
    return {generation, profile: conn.zernioProfileId, imported};
  },
});

/** A small bounded chunk. Account deletion can safely race or finish this work. */
export const clearImported = internalMutation({
  args: {creatorId: v.id("creators"), generation: v.number(), drain: v.optional(v.boolean())},
  handler: async (ctx, a): Promise<boolean> => {
    const conn = await connectionFor(ctx, a.creatorId);
    if (!conn?.zernioCleanupPending || conn.zernioCleanupImported === false || conn.zernioGeneration !== a.generation) return true;
    const batch = 64;
    const more = async () => {
      if (!a.drain) await ctx.scheduler.runAfter(0, internal.connections.zernio.clearImported, a);
      return false;
    };
    const posts = await ctx.db.query("ownPosts").withIndex("by_creator_post", q => q.eq("creatorId", a.creatorId).eq("platform", "tiktok"))
      .filter(q => q.or(q.eq(q.field("source"), "zernio"), q.eq(q.field("source"), "scrape"))).take(batch);
    let remaining = batch;
    for (const p of posts) {
      const reads = await ctx.db.query("ownPostReads").withIndex("by_post", q => q.eq("creatorId", a.creatorId).eq("ownPostId", p._id)).take(remaining);
      for (const read of reads) await ctx.db.delete(read._id);
      remaining -= reads.length;
      if (!remaining) return more();
      await ctx.db.delete(p._id);
      if (!--remaining) return more();
    }
    // Retain manual rows, stripping only attached owner analytics and timeline.
    const manual = await ctx.db.query("ownPosts").withIndex("by_creator_post", q => q.eq("creatorId", a.creatorId).eq("platform", "tiktok"))
      .filter(q => q.neq(q.field("connected"), undefined)).take(remaining);
    for (const p of manual) await ctx.db.patch(p._id, {connected: undefined, reachMultiple: undefined, history: undefined});
    remaining -= manual.length;
    if (!remaining) return more();
    const comments = await ctx.db.query("postComments").withIndex("by_creator", q => q.eq("creatorId", a.creatorId))
      .filter(q => q.eq(q.field("platform"), "tiktok")).take(remaining);
    for (const r of comments) await ctx.db.delete(r._id);
    remaining -= comments.length;
    if (!remaining) return more();
    const snapshots = await ctx.db.query("followerSnapshots").withIndex("by_creator_day", q => q.eq("creatorId", a.creatorId))
      .filter(q => q.eq(q.field("platform"), "tiktok")).take(remaining);
    for (const r of snapshots) await ctx.db.delete(r._id);
    remaining -= snapshots.length;
    if (!remaining) return more();
    const insights = await ctx.db.query("accountInsights").withIndex("by_creator_kind", q => q.eq("creatorId", a.creatorId))
      .filter(q => q.eq(q.field("platform"), "tiktok")).take(remaining);
    for (const r of insights) await ctx.db.delete(r._id);
    return insights.length === remaining ? await more() : true;
  },
});

export const forget = internalMutation({
  args: {creatorId: v.id("creators"), generation: v.optional(v.number())},
  handler: async (ctx, a): Promise<null> => {
    const conn = await connectionFor(ctx, a.creatorId);
    if (!conn || (a.generation !== undefined && (!conn.zernioCleanupPending || a.generation !== conn.zernioGeneration))) return null;
    const now = stamp(conn);
    await ctx.db.patch(conn._id, {
      status:"disconnected", zernioGeneration: now, zernioCleanupPending: undefined, zernioCleanupImported:undefined, zernioAccountId: undefined,
      zernioAccounts: [], zernioProfileId: undefined, zernioRemovedPosts: undefined, detail: undefined, lastSyncedAt: undefined, historyRequestedAt: undefined, updatedAt: now,
    });
    return null;
  },
});

/** Profile-scoped fresh inventory only. Never delete another creator's currently bound account. */
export const mayRemove = internalQuery({
  args: {creatorId: v.id("creators"), generation: v.number(), profile: v.string(), accountId: v.optional(v.string())},
  handler: async (ctx, a): Promise<boolean> => {
    const conn = await connectionFor(ctx, a.creatorId);
    if (!conn?.zernioCleanupPending || conn.zernioGeneration !== a.generation || conn.zernioProfileId !== a.profile) return false;
    const profiles = await ctx.db.query("connections").withIndex("by_zernio_profile", q => q.eq("zernioProfileId", a.profile)).take(2);
    if (profiles.length !== 1 || profiles[0]._id !== conn._id) return false;
    if (!a.accountId) return true;
    const accounts = await ctx.db.query("connections").withIndex("by_zernio_account", q => q.eq("zernioAccountId", a.accountId)).take(2);
    return accounts.every(x => x._id === conn._id);
  },
});

const INCOMPLETE = "TikTok access is off. External cleanup failed. Tap disconnect to retry.";
export async function disconnectFor(ctx: ActionCtx, creatorId: Id<"creators">): Promise<string> {
  const task = await ctx.runMutation(internal.connections.zernio.beginDisconnect, {creatorId});
  if (!task) return "Already disconnected.";
  const {generation, profile} = task;
  try {
    if (task.imported) {
      for (let i = 0; i < 100; i++) {
        if (await ctx.runMutation(internal.connections.zernio.clearImported, {creatorId, generation, drain:true})) break;
        if (i === 99) return INCOMPLETE;
      }
    }
    if (profile) {
      const c = client();
      const current = (accountId?: string): Promise<boolean> => ctx.runQuery(internal.connections.zernio.mayRemove, {creatorId, generation, profile, accountId});
      if (!await current()) return INCOMPLETE;
      const groups = await listAccounts(c, profile);
      if (groups.some(acc => acc.platform !== "tiktok")) return INCOMPLETE;
      // Check the full inventory before the first remote DELETE. A response
      // lacking an explicit profile needs a pre-existing local account match.
      const owned = await ctx.runQuery(internal.connections.zernio.connection, {creatorId});
      for (const acc of groups) {
        if (acc.raw.profileId == null && !owned?.zernioAccounts?.some(row => row.accountId === acc.accountId)) return INCOMPLETE;
        if (!await current(acc.accountId)) return INCOMPLETE;
      }
      for (const acc of groups) {
        if (!await current(acc.accountId)) return INCOMPLETE;
        try { await deleteAccount(c, acc.accountId); }
        catch (e) { if (!(e instanceof ZernioError && e.status === 404)) throw e; }
      }
      if (!await current()) return INCOMPLETE;
      try { await deleteProfile(c, profile); }
      catch (e) { if (!(e instanceof ZernioError && e.status === 404)) throw e; }
    }
    await ctx.runMutation(internal.connections.zernio.forget, {creatorId, generation});
    return "TikTok disconnected.";
  } catch {
    return INCOMPLETE;
  }
}

export const disconnect = action({
  args: {},
  handler: async (ctx): Promise<{ok:boolean; detail:string}> => {
    const me = await ctx.runQuery(internal.connections.zernio.meForConnect, {});
    if (!me) return {ok:false, detail:"no account"};
    const detail = await disconnectFor(ctx, me.creatorId);
    return {ok: detail !== INCOMPLETE, detail};
  },
});

/** The webhook: verified over the raw body, then a reconcile of whichever creator owns the profile. */
export const zernioWebhook = httpAction(async (ctx, request) => {
  const secret = process.env.ZERNIO_WEBHOOK_SECRET;
  if (!secret) return new Response("not configured", { status: 503 });
  const raw = await request.text();
  const ok = await verifySignature(raw, request.headers.get(ZERNIO_SIGNATURE_HEADER) ?? request.headers.get("x-late-signature"), secret);
  if (!ok) return new Response("bad signature", { status: 401 });
  let body: { type?: string; event?: string; data?: Record<string, unknown>; profileId?: string } = {};
  try {
    body = JSON.parse(raw) as typeof body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        typeof (body.type ?? body.event ?? "") !== "string") throw new Error();
  } catch {
    return new Response("bad json", { status: 400 });
  }
  const type = body.type ?? body.event ?? "";
  // Sprint 4e: numbers landed somewhere; pull the delta now rather than at the next hour.
  // Scheduled, so the webhook answers fast and a slow pull can never make Zernio retry it.
  if (type === "analytics.synced") await ctx.scheduler.runAfter(5_000, internal.connections.sync.delta, {});
  // A2: a comment on one of their posts, stored (read only; nothing replies). Idempotent by comment id,
  // so Zernio's retries and redeliveries land once. Answered 200 whatever happens: a comment never makes Zernio retry.
  if (type === "comment.received") {
    try {
      return new Response(await storeWebhookComment(ctx, body, Date.now()), { status: 200 });
    } catch {
      const detail = "failed to save incoming comment";
      console.error(`[zernio webhook] comment: ${detail}`);
      await ctx.runMutation(internal.connections.zernio.recordHealth, { check: "comment webhook", ok: false, detail }).catch(() => null);
      return new Response("comment not stored", { status: 200 });
    }
  }
  const profileId = String(body.profileId ?? body.data?.profileId ?? (body.data?.account as { profileId?: string } | undefined)?.profileId ?? "");
  if (!type.startsWith("account.") || !profileId) return new Response("ignored", { status: 200 });
  const conn = await ctx.runQuery(internal.connections.zernio.byProfile, { zernioProfileId: profileId });
  if (!conn) return new Response("unknown profile", { status: 200 });
  await ctx.scheduler.runAfter(0, internal.connections.zernio.reconcileOne, { creatorId: conn.creatorId });
  return new Response("ok", { status: 200 });
});

export const reconcileOne = internalAction({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ status: string; accounts: number }> => await reconcileFor(ctx, a.creatorId),
});

/** Sprint 4 opens here: read analytics for a connected account and record what came back, before anything depends on its shape. */
export const probeAnalytics = internalAction({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ ok: boolean; detail: string }> => {
    const conn = await ctx.runQuery(internal.connections.zernio.connection, { creatorId: a.creatorId });
    const [acc] = await ctx.runQuery(internal.connections.insightsSync.state, a);
    if (!conn?.zernioProfileId || !acc) return { ok: false, detail: "no connected account with analytics access" };
    try {
      const raw = await postAnalytics(client(), { profileId: conn.zernioProfileId, accountId: acc.accountId, platform: acc.platform, limit: 5 });
      const posts = (raw as {posts?: unknown[]})?.posts;
      const detail = Array.isArray(posts) ? `Received ${posts.length} posts` : "Unexpected response";
      await ctx.runMutation(internal.connections.zernio.recordHealth, { check: "analytics", ok: Array.isArray(posts), detail });
      return { ok: Array.isArray(posts), detail };
    } catch (e) {
      const detail = e instanceof Error ? clip(e.message, 300) : "error";
      await ctx.runMutation(internal.connections.zernio.recordHealth, { check: "analytics", ok: false, detail });
      return { ok: false, detail };
    }
  },
});

export const recordHealth = internalMutation({
  args: { check: v.string(), ok: v.boolean(), detail: v.string() },
  handler: async (ctx, a): Promise<null> => {
    await ctx.db.insert("vendorHealth", { vendor: "zernio", check: a.check, ok: a.ok, detail: a.detail, at: Date.now() });
    return null;
  },
});

/** Dev/operator: subscribe this deployment's webhook once. The secret is chosen here and set on the deployment by the operator. */
export const subscribeDeploymentWebhook = internalAction({
  args: { url: v.string(), secret: v.string() },
  handler: async (_ctx, a): Promise<{ id: string }> => await subscribeWebhook(client(), { name: "Maya creator", url: a.url, secret: a.secret }),
});

/** Dev/operator: what Zernio has on file for this account's webhooks. */
export const listDeploymentWebhooks = internalAction({
  args: {},
  handler: async (): Promise<unknown> => await listWebhooks(client()),
});
