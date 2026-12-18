/**
 * One TikTok per creator. Grant changes, remote revocation, account moves and
 * local disconnection invalidate responses that were already in flight.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { entitlementsFor } from "../billing/tiers";

type Connection = Pick<Doc<"connections">, "provider" | "status" | "zernioAccounts" | "zernioAccountId" | "zernioProfileId" | "zernioGeneration" | "zernioCleanupPending" | "zernioRemovedPosts">;
type Plan = { status: string; tier?: string };
type Read = Pick<QueryCtx, "db">;
export type Grant = { accountId: string; platform: "tiktok"; generation: number; username?: string; profileId?: string };
export type Access = "ready" | "repair" | "waiting" | "unavailable" | "ambiguous" | "disconnecting" | "disconnected";

export function handleOf(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.trim().replace(/^@/, "").toLowerCase();
  return /^[a-z0-9._]{1,40}$/.test(name) ? name : undefined;
}

export function pinnedId(conn: Connection): string | undefined {
  const rows = conn.zernioAccounts?.filter(x => x.platform === "tiktok") ?? [];
  return conn.zernioAccountId ?? (rows.length === 1 ? rows[0].accountId : undefined);
}

export function accessFor(conn: Connection | null): Access {
  if (conn?.zernioCleanupPending) return "disconnecting";
  if (!conn || conn.provider !== "zernio" || conn.status === "disconnected") return "disconnected";
  const rows = conn.zernioAccounts?.filter(x => x.platform === "tiktok") ?? [];
  if (rows.length > 1 || (rows.length && conn.zernioAccountId && rows[0].accountId !== conn.zernioAccountId)) return "ambiguous";
  const row = rows[0];
  if (conn.status === "needs_reconnect" || row?.needsReconnect) return "repair";
  if (!row) return conn.zernioAccountId ? "unavailable" : "waiting";
  if (!row.canFetchAnalytics || !handleOf(row.username) || conn.status !== "connected") return "unavailable";
  return "ready";
}

/** Only already-confirmed legacy connections can lack a username (before username capture). */
export function readableAccounts(conn: Connection, plan: Plan): Grant[] {
  if (conn.provider !== "zernio" || conn.status !== "connected" || conn.zernioCleanupPending ||
      !["active", "trialing", "comped"].includes(plan.status) || entitlementsFor(plan).accounts < 1) return [];
  const rows = conn.zernioAccounts?.filter(x => x.platform === "tiktok") ?? [];
  const account = rows[0];
  if (rows.length !== 1 || !account.accountId || !account.canFetchAnalytics || account.needsReconnect ||
      (conn.zernioAccountId && account.accountId !== conn.zernioAccountId)) return [];
  const username = handleOf(account.username);
  if (conn.zernioGeneration !== undefined && !username) return [];
  return [{ accountId: account.accountId, platform: "tiktok", generation: conn.zernioGeneration ?? 0, username, profileId: conn.zernioProfileId }];
}

export async function connectionFor(ctx: Read, creatorId: Id<"creators">) {
  return await ctx.db.query("connections").withIndex("by_creator", q => q.eq("creatorId", creatorId).eq("provider", "zernio")).first();
}

export function simulated(creator: { clerkUserId?: string } | null): boolean {
  return creator?.clerkUserId?.startsWith("eval-run:fw-") ?? false;
}

export function granted(conn: Connection | null, creator: Pick<Doc<"creators">, "plan" | "handles"> &
  Partial<Pick<Doc<"creators">, "clerkUserId" | "beta" | "ownership">> | null): Grant | null {
  if (!conn || !creator || simulated(creator) || (creator.beta && creator.ownership !== "verified")) return null;
  const grant = readableAccounts(conn, creator.plan)[0];
  if (!grant || (creator.beta && !grant.username) || (grant.username ? grant.username !== handleOf(creator.handles.tiktok) : creator.ownership !== "verified")) return null;
  return grant;
}

/** A delayed scrape, timeline or bootstrap must not resurrect a post removed
 * by the connected account. Retain for the feed's seven day window. */
export const REMOVAL_RETENTION_MS = 7 * 86_400_000;
export function removedPost(conn: Connection | null, postId: string, now = Date.now()): boolean {
  return conn?.zernioRemovedPosts?.some(p => p.postId === postId && p.at >= now - REMOVAL_RETENTION_MS) ?? false;
}

export async function grantFor(ctx: Read, creatorId: Id<"creators">): Promise<Grant | null> {
  return granted(await connectionFor(ctx, creatorId), await ctx.db.get(creatorId));
}

export async function stillGranted(ctx: Read, a: {creatorId: Id<"creators">; platform: string; accountId: string; generation?: number}): Promise<boolean> {
  const grant = await grantFor(ctx, a.creatorId);
  return !!grant && a.platform === grant.platform && grant.accountId === a.accountId && grant.generation === (a.generation ?? 0);
}

/** Old owner-only rows predate accountId. Attribute them only to a single, matching handle. */
export function postForGrant(post: Doc<"ownPosts">, grant: Grant | null, hideImports = false): Doc<"ownPosts"> | null {
  if (post.platform !== "tiktok") return null;
  const account = post.connected?.accountId;
  const owner = handleOf(post.url.match(/^https?:\/\/(?:www\.|m\.)?tiktok\.com\/@([^/]+)\//i)?.[1]);
  if ((post.source === "scrape" || post.source === "zernio") &&
      (hideImports || (!!grant?.username && !!owner && grant.username !== owner))) return null;
  const allowed = grant && (account ? grant.accountId === account : owner && owner === grant.username);
  if (post.source === "zernio" && (!allowed || !post.connected || post.connected.syncStatus !== "synced" ||
      post.connected.asOf === null || post.connected.views === null)) return null;
  if (!allowed && (post.connected || post.reachMultiple !== undefined)) return { ...post, connected: undefined, reachMultiple: undefined, history: undefined };
  return post;
}

/** A public kit only links examples Maya actually observed on the current public profile.
 * A connected report alone never proves a video is public. */
export function kitEvidence(creator:Doc<"creators">, conn:Connection | null, posts:Doc<"ownPosts">[], snapshots:Doc<"followerSnapshots">[], now:number) {
  // Unpaired Deals fixtures have no routable social handle, so a fleet job
  // cannot read a vendor for them. They can only use their own seeded rows.
  const fixture = !conn && !creator.channel.paired && creator.clerkUserId.startsWith("eval:partnership:deals:") &&
    creator.email.endsWith("@eval.invalid") ? snapshots.find(s => s.creatorId === creator._id &&
      /^public:tiktok:eval(?:deals|e2e)_\w+$/.test(s.accountId)) : null;
  const handle = handleOf(creator.handles.tiktok ?? fixture?.accountId.split(":")[2]);
  if (!handle || conn?.zernioCleanupPending) return {posts:[],snapshots:[]};
  const grant = granted(conn,creator);
  const id = grant?.username === handle ? grant.accountId : `public:tiktok:${handle}`;
  return {
    posts:posts.filter(p => p.creatorId === creator._id && p.platform === "tiktok" && p.source === "scrape" && p.metricsAsOf <= now &&
      p.metricsAsOf >= now - 7 * 86_400_000 && p.createTime <= p.metricsAsOf && p.promotedAt === undefined &&
      !removedPost(conn, p.postId, now) &&
      handleOf(p.url.match(/^https:\/\/(?:www\.)?tiktok\.com\/@([a-z0-9._]+)\/(?:photo|video)\/\d+\/?(?:[?#]|$)/i)?.[1]) === handle &&
      (!creator.beta || p.url.match(/\/(?:photo|video)\/(\d+)/)?.[1] === p.postId))
      .map(p => ({...p, url:p.url.split(/[?#]/)[0]})),
    snapshots:snapshots.filter(s=>s.creatorId === creator._id && s.platform === "tiktok" && s.accountId === id && s.at <= now),
  };
}

export function postsForGrant(posts: Doc<"ownPosts">[], grant: Grant | null, hideImports = false) {
  return posts.map(p => postForGrant(p, grant, hideImports)).filter((p): p is Doc<"ownPosts"> => p !== null);
}
