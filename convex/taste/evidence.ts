/** A job can outlive a creator's plan, account grant or permission to use a
 * message. Read the current records again in the transaction that will learn. */
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { connectionFor, granted, handleOf, postForGrant, removedPost } from "../connections/access";
import { pausedByThem } from "../core/paused";

type Creator = Doc<"creators">;
type Post = Doc<"ownPosts">;

export function canLearn(c: Creator | null): c is Creator {
  return !!c && ["trialing", "active", "comped"].includes(c.plan.status) && !pausedByThem(c);
}

export function validSource(c: Creator, m: Doc<"messages"> | null): m is Doc<"messages"> {
  return !!m && m.creatorId === c._id && m.direction === "in" && m.withdrawnAt === undefined &&
    m.memoryExcludedAt === undefined && (m.surface !== "imessage" || (m.contactEpoch ?? 0) === (c.contactEpoch ?? 0));
}

/** One connection lookup per snapshot. When reading account totals too, pass
 * the connection read in the same transaction. Never reuse a previous grant. */
export async function visiblePost(
  ctx: Pick<QueryCtx, "db">, creator: Creator, current?: Doc<"connections"> | null,
) {
  const conn = current === undefined ? await connectionFor(ctx, creator._id) : current;
  const grant = granted(conn, creator);
  const handle = handleOf(creator.handles.tiktok);
  const now = Date.now();
  return (row: Post | null): Post | null => {
    if (!row || row.creatorId !== creator._id || (conn && conn.creatorId !== creator._id) ||
        removedPost(conn, row.postId, now)) return null;
    const post = postForGrant(row, grant, !!conn?.zernioCleanupPending);
    if (!post || !creator.beta) return post;
    if (creator.plan.status === "deleting" || !(post.createTime <= post.metricsAsOf && post.metricsAsOf <= now)) return null;

    // Covers are keyed by the URL's post ID. Validate both parts before
    // serving a cover, a caption, or using the row as a comparison.
    const url = post.url.split(/[?#]/, 1)[0];
    const link = url.match(/^https:\/\/(?:www\.|m\.)?tiktok\.com\/@([a-z0-9._]{1,40})\/(?:video|photo)\/(\d+)\/?$/i);
    if (!link || link[2] !== post.postId) return null;
    const imported = post.source === "scrape" || post.source === "zernio";
    if ((imported || handle) && handleOf(link[1]) !== handle) return null;

    // A matching public link can stand on its own during account repair.
    // Only a report tied to this verified account can add a private reading.
    const report = post.connected;
    const bound = grant?.username && report && report.accountId === grant.accountId && report.syncStatus === "synced" &&
      report.asOf !== null && report.asOf >= post.createTime && report.asOf <= now;
    if (!bound && post.source === "zernio") return null;
    if (!bound && (report || post.reachMultiple !== undefined))
      return { ...post, url, connected: undefined, reachMultiple: undefined, history: undefined };
    return url === post.url ? post : { ...post, url };
  };
}

/** A bounded observation window for writing examples and pattern summaries.
 * A paid post or removed import is never an example of organic performance. */
export async function recentOrganic(
  ctx: Pick<QueryCtx, "db">, creator: Creator, limit: number, now = Date.now(),
): Promise<Post[]> {
  if (creator.plan.status === "deleting") return [];
  const visible = await visiblePost(ctx, creator);
  const rows = await ctx.db.query("ownPosts").withIndex("by_creator", q =>
    q.eq("creatorId", creator._id).lte("createTime", now)).order("desc").take(limit);
  const out: Post[] = [];
  for (const raw of rows) {
    const p = visible(raw);
    if (!p || p.promotedAt !== undefined) continue;
    const report = p.connected;
    const current = report?.syncStatus === "synced" && report.asOf !== null &&
      report.asOf <= now && report.asOf >= p.createTime && now - report.asOf <= 7 * 86_400_000;
    out.push(current ? p : { ...p, connected: undefined, reachMultiple: undefined });
  }
  return out;
}
