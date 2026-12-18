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

/** One connection lookup per snapshot. Never accept another creator's row or
 * learn from an imported account while its rows are being purged. */
export async function visiblePost(ctx: Pick<QueryCtx, "db">, creator: Creator) {
  const conn = await connectionFor(ctx, creator._id);
  const grant = granted(conn, creator);
  return (row: Post | null): Post | null => {
    if (!row || row.creatorId !== creator._id || removedPost(conn, row.postId)) return null;
    const post = postForGrant(row, grant, !!conn?.zernioCleanupPending);
    if (creator.beta && post?.source === "scrape") {
      const owner = handleOf(post.url.match(/^https:\/\/(?:www\.|m\.)?tiktok\.com\/@([^/]+)\//i)?.[1]);
      if (!owner || owner !== handleOf(creator.handles.tiktok)) return null;
    }
    return post;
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
