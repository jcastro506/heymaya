/**
 * The niche sweep (plan §3.2, §6 Sprint 2): once a day per distinct lane keyword
 * across the fleet, search TikTok, write observations tagged with the
 * keyword, and turn the fastest-moving posts into `shape` signals for every creator
 * whose dossier carries that keyword. Shared by keyword, never by creator.
 *
 * v1 ranking: views per hour since posting within the search page; the top few per
 * keyword become candidates. Format cards and corroboration (§13.2) refine this once
 * the watcher runs on the lane.
 */

import { enabledPlatforms } from "../config/platforms";
import { clip } from "../lib/clip";
import { v } from "convex/values";
import { coverKey, rememberMedia } from "../media";
import { internalAction, internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { THRESHOLDS } from "../config/thresholds";
import { countPage, delayFor, discoveryCounts, eligible, groupTopics, MAX_RECIPIENTS, type TopicGroup } from "../lib/discovery";
import { follows, observe, scheduleFor, seenPost, snapshot } from "./discovery";
import { normalizeHandle } from "../reads/key";
import { drillCheck, faultFor } from "../eval/faults";
import { chunks, isAdCaption, readHealth } from "./sampler";
import { HOURLY_SPREAD_MS } from "../core/fanout";

const PER_KEYWORD = 3;

interface Post {
  postId: string;
  url: string | null;
  caption: string | null;
  postedAt: number | null;
  metrics: {
    viewCount: number | null;
    likeCount: number | null;
    commentCount: number | null;
    shareCount: number | null;
    saveCount: number | null;
  };
  authorHandle?: string | null;
  thumbnailUrl?: string | null;
  raw?: { is_ad?: boolean; author?: { unique_id?: string } } | null;
}

const creatorV = v.optional(v.id("creators"));
const topicV = v.object({ keyword: v.string(), region: v.optional(v.string()), creatorIds: v.array(v.id("creators")) });
export const TOPIC_PAGE = 64;

// For diagnostics only, with a hard bound. The scheduled job uses topicPage.
export const distinctKeywords = internalQuery({
  args: {},
  handler: async (ctx): Promise<TopicGroup[]> => {
    const rows = await ctx.db
      .query("schedule")
      .withIndex("by_paired_status", (q) => q.eq("paired", true))
      .take(2001);
    if (rows.length > 2000) throw Error("use topicPage for larger cohorts");
    return groupTopics(rows.filter((row) => eligible(row)));
  },
});

export const topicPage = internalQuery({
  args: { cursor: v.optional(v.string()), now: v.number(), creatorId: creatorV },
  handler: async (ctx, a): Promise<{ groups: TopicGroup[]; next?: string }> => {
    if (a.creatorId) {
      const row = await scheduleFor(ctx, a.creatorId);
      return { groups: row && eligible(row, true) ? groupTopics([row], a.now) : [] };
    }
    const page = await ctx.db
      .query("schedule")
      .withIndex("by_paired_status", (q) => q.eq("paired", true))
      .paginate({ numItems: TOPIC_PAGE, cursor: a.cursor ?? null });
    return {
      groups: groupTopics(
        page.page.filter((row) => eligible(row)),
        a.now,
      ),
      next: page.isDone ? undefined : page.continueCursor,
    };
  },
});

export const audience = internalQuery({
  args: { topic: topicV, scheduledAt: v.number(), creatorId: creatorV },
  handler: async (ctx, a): Promise<Id<"creators">[]> => {
    const out: Id<"creators">[] = [];
    for (const id of new Set(a.topic.creatorIds)) if (await follows(ctx, id, a.topic, a.scheduledAt, a.creatorId)) out.push(id);
    return out;
  },
});

export const recordSearch = internalMutation({
  args: {
    platform: v.union(v.literal("tiktok"), v.literal("instagram")),
    keyword: v.string(),
    posts: v.any(),
    now: v.number(),
    snapshotKey: v.optional(v.string()),
    simulated: v.optional(v.boolean()),
    region: v.optional(v.string()),
  },
  handler: async (
    ctx,
    a,
  ): Promise<Array<{ postId: string; url: string; author: string; velocity: number; views: number; ageHours: number }>> => {
    return snapshot(ctx, a.snapshotKey, a.now, async () => {
      const posts = (a.posts as Post[]).filter(
        (p) => p.postId && p.postedAt && p.postedAt > 0 && !p.raw?.is_ad && !isAdCaption(p.caption),
      );
      if (!a.simulated)
        await rememberMedia(
          ctx,
          posts
            .filter((p) => p.thumbnailUrl)
            .slice(0, 12)
            .map((p) => ({
              platform: a.platform,
              kind: "cover" as const,
              key: coverKey(a.platform, p.url, p.postId) ?? p.postId,
              url: p.thumbnailUrl!,
            })),
        );
      const out: Array<{ postId: string; url: string; author: string; velocity: number; views: number; ageHours: number }> = [];
      for (const p of posts) {
        const createTime = p.postedAt ? (p.postedAt < 1e12 ? p.postedAt * 1000 : p.postedAt) : a.now;
        const ageHours = Math.max(0.5, (a.now - createTime) / 3_600_000);
        const views = p.metrics.viewCount ?? 0;
        const author = normalizeHandle(p.authorHandle ?? p.raw?.author?.unique_id ?? "");
        const url = p.url ?? (a.platform === "tiktok" && author ? `https://www.tiktok.com/@${author}/video/${p.postId}` : "");
        if (!author || !url || views <= 0 || ageHours > 168 || createTime > a.now) continue;
        if (!a.simulated)
          await observe(ctx, {
            region: a.region ?? "US",
            platform: a.platform,
            postId: p.postId,
            authorHandle: author,
            url,
            createTime,
            sampledAt: a.now,
            ageHours,
            views,
            likes: p.metrics.likeCount ?? 0,
            comments: p.metrics.commentCount ?? 0,
            shares: p.metrics.shareCount ?? 0,
            saves: p.metrics.saveCount ?? undefined,
            clipId: (p as { clipId?: string | null }).clipId ?? undefined,
            keywords: [a.keyword],
            source: `search.${a.platform}`,
            ...(p.caption ? { caption: clip(p.caption.split("\n")[0], 160) } : {}),
            paidPromotion: false,
          });
        out.push({ postId: p.postId, url, author, velocity: views / ageHours, views, ageHours: Number(ageHours.toFixed(1)) });
      }
      return out.sort((x, y) => y.velocity - x.velocity).slice(0, PER_KEYWORD);
    });
  },
});

export const writeShapes = internalMutation({
  args: {
    topic: topicV,
    scheduledAt: v.number(),
    creatorId: creatorV,
    picks: v.array(
      v.object({
        postId: v.string(),
        url: v.string(),
        author: v.string(),
        velocity: v.number(),
        views: v.number(),
        ageHours: v.number(),
      }),
    ),
    now: v.number(),
  },
  handler: async (ctx, a): Promise<{ written: number }> => {
    if (a.topic.creatorIds.length > MAX_RECIPIENTS) throw Error("topic batch too large");
    let written = 0;
    for (const id of a.topic.creatorIds) {
      if (!(await follows(ctx, id, a.topic, a.scheduledAt, a.creatorId))) continue;
      for (const p of a.picks) {
        if (!p.url || (await seenPost(ctx, id, p.postId))) continue;
        await ctx.db.insert("signals", {
          creatorId: id,
          searchRegion: a.topic.region ?? "US",
          searchTopic: a.topic.keyword,
          kind: "shape",
          sourcePostIds: [p.postId],
          score: Math.min(10, Number((p.velocity / 1000).toFixed(2))), // views per hour, in thousands; a lane-relative score arrives with benchmarks
          corroboration: { accounts: 0, soundRising: false },
          verdict: "pending",
          url: p.url,
          detected: `one of this week’s faster results for "${a.topic.keyword}" (searched from ${a.topic.region ?? "US"}, origin unknown): ${p.views.toLocaleString()} views at ${p.ageHours}h by @${p.author}; ${p.url}`,
          why: `one of this week’s faster results for "${a.topic.keyword}" (searched from ${a.topic.region ?? "US"}, origin unknown): ${p.views.toLocaleString()} views at ${p.ageHours}h by @${p.author}; ${p.url}`,
          thresholdsVersion: THRESHOLDS.version,
          createdAt: a.now,
        });
        written += 1;
      }
    }
    return { written };
  },
});

export const SWEEP_BATCH = 15;

export const run = internalAction({
  args: {
    creatorId: creatorV,
    batch: v.optional(v.array(topicV)),
    cursor: v.optional(v.string()),
    scheduledAt: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    keywords: number;
    signals: number;
    failed: number;
    batches?: number;
    counts?: ReturnType<typeof discoveryCounts>;
  }> => {
    const scheduledAt = args.scheduledAt ?? Date.now();
    const { creatorId } = args;
    let keywords = args.batch;
    if (!keywords) {
      const page = await ctx.runQuery(internal.scout.sweep.topicPage, { now: scheduledAt, cursor: args.cursor, creatorId });
      keywords = page.groups;
      if (page.next) await ctx.scheduler.runAfter(0, internal.scout.sweep.run, { cursor: page.next, scheduledAt });
      if (page.next || args.cursor || keywords.length > SWEEP_BATCH) {
        const parts = chunks(keywords, SWEEP_BATCH);
        for (const batch of parts) {
          const seed = batch[0].keyword + ":" + batch[0].creatorIds[0];
          await ctx.scheduler.runAfter(delayFor(seed, HOURLY_SPREAD_MS), internal.scout.sweep.run, {
            batch,
            scheduledAt,
            creatorId,
          });
        }
        return { keywords: keywords.length, signals: 0, failed: 0, batches: parts.length };
      }
    }
    const counts = discoveryCounts();
    let signals = 0,
      failed = 0,
      firstError = "";
    for (const topic of keywords) {
      const ids = await ctx.runQuery(internal.scout.sweep.audience, { topic, creatorId, scheduledAt });
      counts.skipped += topic.creatorIds.length - ids.length;
      if (!ids.length) continue;
      const { keyword, region = "US" } = topic;
      for (const platform of enabledPlatforms()) {
        counts.requested++;
        let sourceFailed = true;
        try {
          const r = await ctx.runAction(internal.reads.read.read, {
            kind: "search.keyword",
            params: { keyword, region, window: "this-week", sort: "most-liked" },
            creatorId,
          });
          sourceFailed = false;
          countPage(counts, ids.length, r, Date.now());
          const value = r.value as { posts?: Post[] } | Post[] | null;
          const posts = Array.isArray(value) ? value : (value?.posts ?? []);
          if (!posts.length) continue;
          const picks = await ctx.runMutation(internal.scout.sweep.recordSearch, {
            platform,
            keyword,
            region,
            posts,
            now: r.fetchedAt,
            snapshotKey: r.simulated ? undefined : r.key,
            simulated: r.simulated,
          });
          if (!picks.length) continue;
          for (const creatorIds of chunks(ids, MAX_RECIPIENTS)) {
            const { written } = await ctx.runMutation(internal.scout.sweep.writeShapes, {
              creatorId,
              topic: { keyword, region, creatorIds },
              picks,
              scheduledAt,
              now: r.fetchedAt,
            });
            signals += written;
          }
        } catch (error) {
          failed++;
          firstError ||= sourceFailed
            ? clip(error instanceof Error ? error.message : String(error), 160)
            : "topic publication failed";
          console.error("[sweep]", firstError);
        }
      }
    }
    const health = readHealth(counts.requested, failed);
    if (health) {
      const fault = args.creatorId ? await faultFor(ctx, args.creatorId, "scrapecreators", { count: false }) : null;
      await ctx.runMutation(internal.core.smoke.record, {
        vendor: "scrapecreators",
        check: drillCheck(args.creatorId ? "read:creator" : "read", fault),
        ok: health.ok,
        detail: {
          job: "sweep",
          counts,
          ...(args.creatorId ? { creatorId: args.creatorId } : {}),
          summary: health.detail,
          ...(firstError ? { firstError } : {}),
        },
      });
    }
    return { keywords: counts.requested, signals, failed, counts };
  },
});
