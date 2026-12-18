/**
 * The catalogue read (plan §13.1). Pass one is code: profile, posts, baseline,
 * multiples. Pass two is transcripts for the sample. Pass three, watching, lands
 * with the Gemini client. Then one writer call synthesizes the dossier (§14.1),
 * validated by Zod before it is written. The job enqueues `first_read` at the end.
 */

import { normalizeHandle } from "../reads/key";
import { connectionFor, granted, handleOf, postForGrant, removedPost } from "../connections/access";
import { freshConnected } from "../connections/numbers";
import { EXPERT_READ, evidenceOf } from "./evidence";
import { enabledPlatforms } from "../config/platforms";
import { v } from "convex/values";
import { coverKey, rememberMedia } from "../media";
import { appendHistory, normalsByPlatform, multipleFor } from "../core/normal";
import { internalAction, internalQuery, type MutationCtx, type QueryCtx } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { callModel } from "../core/llm";
import { REGISTRY } from "../agent/registry";
import { DossierSchema, DOSSIER_JSON_SHAPE, honestDossier } from "../contracts/dossier";
import { OFFER } from "./suggest";
import { driftShare, LANE } from "./lane";
import { SOUL } from "../agent/soul";
import { summarize, type Affinity } from "../taste/affinities";
import { separatedCreator } from "../taste/separation";
import { clip } from "../lib/clip";

const TRANSCRIPT_CAP = 40; // tonight: transcripts for the sample only; the full-catalogue pass follows with batch

interface PostIn {
  platform: "tiktok" | "instagram";
  postId: string;
  url: string | null;
  caption: string | null;
  postedAt: number | null;
  metrics: { likeCount: number | null; commentCount: number | null; viewCount: number | null; shareCount: number | null; saveCount: number | null };
  mediaType: string;
  videoDurationSec: number | null;
  thumbnailUrl?: string | null;
}

export const creatorHandles = internalQuery({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<Doc<"creators"> | null> => (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null,
});

/** Upsert own posts from a normalized page; returns how many were new. */
const normUrl = (u: string) => u.replace(/\?.*$/, "").replace(/\/$/, "").toLowerCase();

async function sameUrlRow(ctx: MutationCtx, creatorId: Id<"creators">, platform: string, url: string): Promise<Doc<"ownPosts"> | null> {
  const rows = (await ctx.db.query("ownPosts").withIndex("by_creator", (q) => q.eq("creatorId", creatorId)).order("desc").take(300)) as Doc<"ownPosts">[];
  const want = normUrl(url);
  return rows.find((r) => r.platform === platform && normUrl(r.url) === want) ?? null;
}

export const upsertOwnPosts = internalMutation({
  args: { creatorId: v.id("creators"), posts: v.any(), now: v.number(), handle: v.optional(v.string()) },
  handler: async (ctx, a): Promise<{ inserted: number; total: number; insertedIds: Id<"ownPosts">[] }> => {
    const owner=await ctx.db.get(a.creatorId);
    const conn = await connectionFor(ctx, a.creatorId);
    if(!owner || owner.plan.status==="deleting" || conn?.zernioCleanupPending || !Array.isArray(a.posts) ||
      (a.handle && normalizeHandle(owner.handles.tiktok??"")!==normalizeHandle(a.handle)))
      return {inserted:0,total:0,insertedIds:[]};
    const posts = (a.posts as PostIn[]).filter(p => {
      if (!p?.postId || !p.metrics || (p.platform === "tiktok" && removedPost(conn, p.postId))) return false;
      const postOwner = typeof p.url === "string" ? handleOf(p.url.match(/^https:\/\/(?:www\.|m\.)?tiktok\.com\/@([^/]+)\//i)?.[1]) : undefined;
      return !postOwner || !a.handle || postOwner === handleOf(a.handle);
    });
    // Covers for both platforms, kept once (convex/media.ts); the read already carried them.
    await rememberMedia(ctx, posts.filter((p) => p.postId && p.thumbnailUrl).map((p) => ({ platform: p.platform, kind: "cover" as const, key: coverKey(p.platform, p.url, p.postId) ?? p.postId, url: p.thumbnailUrl! })));
    let inserted = 0;
    const insertedIds: Id<"ownPosts">[] = [];
    for (const p of posts) {
      if (!p.postId) continue;
      const existing = await ctx.db
        .query("ownPosts")
        .withIndex("by_creator_post", (q) => q.eq("creatorId", a.creatorId).eq("platform", p.platform).eq("postId", p.postId))
        .first();
      // A fresh public observation needs its own complete base. A private count
      // cannot fill a hole in it or stand in for evidence the post is public.
      const complete = [p.metrics.viewCount,p.metrics.likeCount,p.metrics.commentCount,p.metrics.shareCount]
        .every(n=>typeof n==="number" && Number.isSafeInteger(n) && n>=0);
      const metrics = complete ? {
        views: p.metrics.viewCount!,
        likes: p.metrics.likeCount!,
        comments: p.metrics.commentCount!,
        shares: p.metrics.shareCount!,
        saves: Number.isSafeInteger(p.metrics.saveCount) && p.metrics.saveCount! >= 0 ? p.metrics.saveCount! : undefined,
      } : null;
      if (existing) {
        // The read's shape can be corrected after the row was first written (a photo that
        // was called a video); identity-level facts follow the latest read, numbers too.
        if(existing.metricsAsOf>a.now) continue;
        const update=existing.metricsAsOf<a.now && (existing.source==="zernio" || existing.source==="scrape");
        await ctx.db.patch(existing._id, {
          ...(update && metrics ? {metrics, source:"scrape" as const, metricsAsOf:a.now,
            history:appendHistory(existing.history,{at:a.now,views:metrics.views})}:{}),
          contentType: p.mediaType === "carousel" ? "carousel" : p.mediaType === "image" ? "photo" : "video",
          ...(p.videoDurationSec ? { durationSec: p.videoDurationSec } : {}),
        });
        continue;
      }
      // TikTok's single-post, transcript and comment endpoints key on the public URL, so
      // a missing share_url is rebuilt from the handle and id rather than left empty.
      const url = p.url ?? (p.platform === "tiktok" && a.handle ? `https://www.tiktok.com/@${a.handle}/video/${p.postId}` : "");
      // Live 2026-09-05: the connected feed can create the row first, keyed by the id in the
      // platform URL, while the scrape keys Instagram by its numeric pk. Same post, two rows.
      // A row with the same URL is the same post: it takes the scrape's identity and keeps
      // its connected numbers.
      const byUrl = url ? await sameUrlRow(ctx, a.creatorId, p.platform, url) : null;
      if (byUrl) {
        await ctx.db.patch(byUrl._id, {
          postId: p.postId,
          createTime: p.postedAt ? (p.postedAt < 1e12 ? p.postedAt * 1000 : p.postedAt) : byUrl.createTime,
          contentType: p.mediaType === "carousel" ? "carousel" : p.mediaType === "image" ? "photo" : "video",
          durationSec: p.videoDurationSec ?? byUrl.durationSec,
          caption: p.caption ?? byUrl.caption,
          hashtags: (p.caption ?? "").match(/#[\p{L}\p{N}_]+/gu)?.map((h) => h.slice(1).toLowerCase()) ?? byUrl.hashtags,
          ...(byUrl.metricsAsOf>=a.now || !metrics || !["scrape","zernio"].includes(byUrl.source) ? {} : { metrics, source:"scrape" as const, metricsAsOf:a.now }),
        });
        continue;
      }
      if (!metrics) continue;
      insertedIds.push(await ctx.db.insert("ownPosts", {
        history: [{ at: a.now, views: metrics.views }],
        creatorId: a.creatorId,
        platform: p.platform,
        postId: p.postId,
        url,
        createTime: p.postedAt ? (p.postedAt < 1e12 ? p.postedAt * 1000 : p.postedAt) : a.now,
        contentType: p.mediaType === "carousel" ? "carousel" : p.mediaType === "image" ? "photo" : "video",
        durationSec: p.videoDurationSec ?? undefined,
        caption: p.caption ?? "",
        hashtags: (p.caption ?? "").match(/#[\p{L}\p{N}_]+/gu)?.map((h) => h.slice(1).toLowerCase()) ?? [],
        metrics,
        metricsAsOf: a.now,
        source: "scrape",
      }));
      inserted += 1;
    }
    const total = (await ctx.db.query("ownPosts").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).collect()).length;
    return { inserted, total, insertedIds };
  },
});

/** Keep removed, unauthorized and stale owner-only results out of both the
 * denominator and the next dossier. Public evidence stays usable independently. */
async function catalogueRows(ctx: Pick<QueryCtx,"db">, creatorId: Id<"creators">, now: number) {
  const creator = await ctx.db.get(creatorId);
  if (!creator || creator.plan.status === "deleting") return [];
  const conn = await connectionFor(ctx, creatorId);
  const grant = granted(conn, creator);
  const rows = await ctx.db.query("ownPosts").withIndex("by_creator", q => q.eq("creatorId", creatorId)).order("desc").collect();
  return rows.flatMap(row => {
    if (row.platform !== "tiktok") return [];
    const post = postForGrant(row, grant, conn?.zernioCleanupPending);
    if (!post || removedPost(conn, row.postId, now)) return [];
    if (post.source === "zernio" && (!post.connected || !freshConnected(post.connected, now))) return [];
    if (creator.beta && post.source === "scrape" && handleOf(post.url.match(/^https:\/\/(?:www\.|m\.)?tiktok\.com\/@([^/]+)\//i)?.[1]) !== handleOf(creator.handles.tiktok)) return [];
    return [post];
  });
}

/**
 * Every post's multiple against their settled normal on its own platform (core/normal.ts, the
 * one definition). `baseline` reports the normal of the platform they post most on.
 */
export const computeMultiples = internalMutation({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ baseline: number | null; posts: number }> => {
    const now = Date.now();
    const rows = await catalogueRows(ctx, a.creatorId, now);
    if (rows.length === 0) return { baseline: null, posts: 0 };
    const normals = normalsByPlatform(rows, now);
    for (const r of rows) {
      const m = multipleFor(r, normals);
      if (m !== r.multiple) await ctx.db.patch(r._id, { multiple: m });
    }
    const counts = new Map<string, number>();
    for (const r of rows) counts.set(r.platform, (counts.get(r.platform) ?? 0) + 1);
    const main = [...counts.entries()].sort((x, y) => y[1] - x[1])[0][0];
    return { baseline: normals.get(main)?.value ?? null, posts: rows.length };
  },
});

export const ownPostsFor = internalQuery({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<Doc<"ownPosts">[]> =>
    await catalogueRows(ctx, a.creatorId, Date.now()),
});

export const storeTranscript = internalMutation({
  args: { ownPostId: v.id("ownPosts"), transcript: v.string(), sample: v.array(v.string()) },
  handler: async (ctx, a): Promise<null> => {
    const post = await ctx.db.get(a.ownPostId);
    if (!post) return null;
    const conn = await connectionFor(ctx, post.creatorId);
    if (!postForGrant(post,granted(conn,await ctx.db.get(post.creatorId)),conn?.zernioCleanupPending) ||
        removedPost(conn,post.postId)) return null;
    await ctx.db.patch(a.ownPostId, { transcript: a.transcript, sample: a.sample });
    return null;
  },
});

export const writeDossier = internalMutation({
  args: { creatorId: v.id("creators"), dossier: v.any(), mode: v.union(v.literal("full"), v.literal("thin"), v.literal("newCreator")), epoch: v.optional(v.number()) },
  handler: async (ctx, a): Promise<{ version: number; stored: boolean }> => {
    const creator = (await ctx.db.get(a.creatorId)) as Doc<"creators">;
    if (!creator || creator.plan.status === "deleting" || (a.epoch ?? 0) !== (creator.memoryEpoch ?? 0)) return { version: creator?.dossierVersion ?? 0, stored: false };
    const version = (creator.dossierVersion ?? 0) + 1;
    const next = { ...(a.dossier as object), version } as Record<string, unknown>;
    const prev = (creator.dossier ?? null) as Record<string, unknown> | null;
    // §15.7: a rewrite is a diff row, never a silent overwrite. Section-level, by code.
    const changed = prev ? Object.keys({ ...prev, ...next }).filter((k) => k !== "version" && k !== "readFrom" && JSON.stringify(prev[k]) !== JSON.stringify(next[k])) : Object.keys(next);
    await ctx.db.patch(a.creatorId, { dossier: next, dossierVersion: version, dossierPrevious: prev ?? undefined, dossierDiff: { version, at: Date.now(), changed }, mode: a.mode, updatedAt: Date.now() });
    return { version, stored: true };
  },
});

/** Pick the sample to watch/transcribe (§13.1): latest 8, top 12, weakest 6, plus history spread. */
export function pickSample(rows: Doc<"ownPosts">[]): Map<Id<"ownPosts">, string[]> {
  const tags = new Map<Id<"ownPosts">, string[]>();
  const add = (r: Doc<"ownPosts">, t: string) => tags.set(r._id, [...(tags.get(r._id) ?? []), t]);
  const byTime = [...rows].sort((a, b) => b.createTime - a.createTime);
  byTime.slice(0, 8).forEach((r) => add(r, "recent"));
  const withMultiple = rows.filter((r) => r.multiple !== undefined);
  [...withMultiple].sort((a, b) => (b.multiple ?? 0) - (a.multiple ?? 0)).slice(0, 12).forEach((r) => add(r, "top"));
  const twoDays = Date.now() - 48 * 3600 * 1000;
  [...withMultiple].filter((r) => r.createTime < twoDays).sort((a, b) => (a.multiple ?? 0) - (b.multiple ?? 0)).slice(0, 6).forEach((r) => add(r, "weak"));
  if (byTime.length > 40) {
    const older = byTime.slice(40);
    const step = Math.max(1, Math.floor(older.length / 8));
    for (let i = 0; i < older.length && tags.size < TRANSCRIPT_CAP; i += step) add(older[i], "history");
  }
  return tags;
}

export const run = internalAction({
  /**
   * `watchCap` / `transcriptCap`: fewer watched and transcribed posts than a real signup gets. Only
   * the first-week simulation passes them (a watched post is 10 vendor credits); absent, the read is
   * the product's own (TRANSCRIPT_CAP, WATCH_CAP).
   */
  args: { creatorId: v.id("creators"), watchCap: v.optional(v.number()), transcriptCap: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ ok: boolean; reason?: string }> => {
    const creator = await ctx.runQuery(internal.onboarding.ingest.creatorHandles, { creatorId: args.creatorId });
    const transcriptCap = Math.max(0, Math.min(TRANSCRIPT_CAP, args.transcriptCap ?? TRANSCRIPT_CAP));
    if (!creator) return { ok: false, reason: "creator not found" };
    const platforms = enabledPlatforms().filter((p) => creator.handles[p]);
    if (platforms.length === 0) return { ok: false, reason: "no handles to read" };

    // A public read is one recent page. Rank examples within the observed sample only.
    const readFrom = { tiktokPosts: 0, instagramPosts: 0, transcripts: 0, watched: 0, sampledFromHistory: false };
    for (const platform of platforms) {
      const current: Doc<"creators"> | null = await ctx.runQuery(internal.onboarding.ingest.creatorHandles, { creatorId: creator._id });
      if (!current || (current.plan as { status: string }).status === "deleting") return { ok: false, reason: "creator is deleting" };
      const handle = creator.handles[platform]!;
      try {
        const r = await ctx.runAction(internal.reads.read.read, {
          kind:"account.posts", params:{platform,handle,sort:"latest",slot:"onboarding"}, creatorId:creator._id,
        });
        const posts = (Array.isArray(r.value) ? r.value : []) as PostIn[];
        const {inserted}=await ctx.runMutation(internal.onboarding.ingest.upsertOwnPosts,
          {creatorId:creator._id,posts,now:r.fetchedAt,handle});
        if (platform==="tiktok") readFrom.tiktokPosts+=inserted;
        else readFrom.instagramPosts+=inserted;
      } catch(err) {
        console.error(`[ingest] ${platform} recent posts read failed: ${String(err)}`);
      }
    }
    // A connected account carries their whole recent history with saves and shares, at no read cost: pull it
    // before she forms her view, so she reads months, not the last few weeks (2026-11-04: a tester's read saw
    // ten posts, all from one Halloween-heavy month, and missed the series that never missed).
    try { await ctx.runAction(internal.connections.sync.bootstrap, { creatorId: creator._id }); } catch (err) { console.error(`[ingest] connected history failed: ${String(err).slice(0, 160)}`); }
    const { posts } = await ctx.runMutation(internal.onboarding.ingest.computeMultiples, { creatorId: creator._id });
    const mode: "full" | "thin" | "newCreator" = posts <= 4 ? "newCreator" : posts <= 30 ? "thin" : "full";

    // Pass two: transcripts for the sample.
    const rows = await ctx.runQuery(internal.onboarding.ingest.ownPostsFor, { creatorId: creator._id });
    const sample = pickSample(rows);
    readFrom.sampledFromHistory = [...sample.values()].some((t) => t.includes("history"));
    let transcribed = 0;
    for (const row of rows) {
      const beforeTranscript = await ctx.runQuery(internal.onboarding.ingest.creatorHandles, { creatorId: creator._id });
      if (!beforeTranscript || (beforeTranscript.plan as { status: string }).status === "deleting") return { ok: false, reason: "creator is deleting" };
      const tags = sample.get(row._id);
      if (!tags || transcribed >= transcriptCap || row.contentType !== "video" || !row.url) continue;
      try {
        const r = await ctx.runAction(internal.reads.read.read, {
          kind: "post.transcript",
          params: { platform: row.platform, url: row.url },
          creatorId: creator._id,
        });
        const t = (r.value as { transcript?: string | null } | null)?.transcript ?? null;
        await ctx.runMutation(internal.onboarding.ingest.storeTranscript, { ownPostId: row._id, transcript: t ?? "", sample: tags });
        if (t) transcribed += 1;
      } catch (err) {
        console.error(`[ingest] transcript failed for ${row.url}: ${String(err)}`);
      }
    }
    readFrom.transcripts = transcribed;

    // Pass three: watch the sample (Gemini, one post per call). Degrades per post, never blocks.
    try {
      const beforeWatch = await ctx.runQuery(internal.onboarding.ingest.creatorHandles, { creatorId: creator._id });
      if (!beforeWatch || (beforeWatch.plan as { status: string }).status === "deleting") return { ok: false, reason: "creator is deleting" };
      const w = await ctx.runAction(internal.onboarding.watch.run, { creatorId: creator._id, ...(args.watchCap !== undefined ? { max: args.watchCap } : {}) });
      readFrom.watched = w.watched;
    } catch (err) {
      console.error(`[ingest] watch pass failed: ${String(err)}`);
    }

    const synth = await ctx.runAction(internal.onboarding.ingest.synthesize, { creatorId: creator._id, mode, readFrom, reason: "onboarding", expectedEpoch:creator.memoryEpoch ?? 0 });
    if (!synth.ok) return synth;
    // Sprint 4f: what their posts are about, grouped, before she speaks. A failure here
    // must not cost them the first message; the read is retried by the weekly rewrite.
    try { await ctx.runAction(internal.onboarding.clusters.read, { creatorId: creator._id }); } catch (err) { console.error(`[ingest] cluster read failed: ${String(err)}`); }
    await ctx.runMutation(internal.core.jobs.enqueue, {
      kind: "first_read",
      idempotencyKey: `first_read:${creator._id}:after_ingest`,
      creatorId: creator._id,
      payloadJson: JSON.stringify({ after: "ingest" }),
    });
    // Their posts into her memory, with what she saw in them (2026-09-07).
    try { await ctx.runAction(internal.agent.postMemory.indexAll, { creatorId: creator._id }); } catch (err) { console.error(`[ingest] post memory failed: ${String(err).slice(0, 120)}`); }
    // Day one is a working day: their roster is sampled now, not at the next six-hour sweep.
    // The scout judges after the first read has gone out (scheduled there), never before it:
    // live 2026-09-06 an idea reached the phone while the read was still being written.
    try {
      await ctx.runAction(internal.scout.sampler.run, { creatorId: creator._id });
    } catch (err) {
      console.error(`[ingest] day-one sample failed: ${String(err).slice(0, 160)}`);
    }
    return { ok: true };
  },
});

/**
 * learn-creator (§11.2, §15.7): one writer call over everything, validated before it
 * is written. Runs at onboarding and again weekly after the review, with the house
 * rules, their notes, their taste and the previous dossier in front of it so a
 * correction ("not quite") is folded in and a creator who changes direction is seen
 * changing. The previous dossier and the changed sections are stored beside the new one.
 */
export const synthesize = internalAction({
  // `said`: their own words, when a correction is why this runs (onboarding/redirect).
  args: { creatorId: v.id("creators"), mode: v.optional(v.union(v.literal("full"), v.literal("thin"), v.literal("newCreator"))), readFrom: v.optional(v.any()), reason: v.union(v.literal("onboarding"), v.literal("weekly"), v.literal("correction")), expectedEpoch:v.optional(v.number()), said: v.optional(v.string()) },
  handler: async (ctx, args): Promise<{ ok: boolean; reason?: string }> => {
    const creator = await ctx.runQuery(internal.onboarding.ingest.creatorHandles, { creatorId: args.creatorId });
    if (!creator) return { ok: false, reason: "creator not found" };
    if (creator.plan.status==="deleting" || (args.expectedEpoch!==undefined && args.expectedEpoch!==(creator.memoryEpoch??0)))
      return {ok:false,reason:"creator memory changed"};
    const learn = await ctx.runQuery(internal.onboarding.ingest.learnInputs, { creatorId: creator._id });
    if (!learn) return { ok: false, reason: "creator not found" };
    const fresh = (await ctx.runQuery(internal.onboarding.ingest.ownPostsFor, { creatorId: creator._id })).filter(p=>p.promotedAt===undefined);
    const eligible = new Set(fresh.map(p=>p._id));
    const posts = fresh.length;
    const mode: "full" | "thin" | "newCreator" = args.mode ?? (posts <= 4 ? "newCreator" : posts <= 30 ? "thin" : "full");
    const views = fresh.slice(0, 20).map((r) => r.metrics.views).sort((x, y) => x - y);
    const baseline = views.length >= 5 ? views[Math.floor(views.length / 2)] : null;
    const reads = await ctx.runQuery(internal.onboarding.watch.readsFor, { creatorId: creator._id });
    const cards = reads.filter(r=>eligible.has(r.ownPostId)).map((r) => ({ postId: (r.card as { postId?: string })?.postId ?? "", depth: r.depth, card: r.card }));
    // The honesty rules judge what is stored, not the onboarding counters (which a rewrite inherits, and which read 0 for Instagram-only accounts, live 2026-09-29).
    const facts = { postsRead: posts, watched: cards.filter((c) => c.depth === "watch").length };
    const readFrom = (args.readFrom as Record<string, unknown> | undefined) ?? (learn.dossier as { readFrom?: Record<string, unknown> } | null)?.readFrom ?? { tiktokPosts: 0, instagramPosts: 0, transcripts: 0, watched: cards.filter((c) => c.depth === "watch").length, sampledFromHistory: false };
    // Every post with saves, shares and the holiday it sat on, and their usual to read it against (onboarding/evidence).
    const { posts: digest, usual } = evidenceOf(fresh.slice(0, 200), Date.now(), clip);
    const system = `${SOUL}\n\n# Skill: learn-creator\nYou are writing the creator's dossier from their own posts. Every claim must cite post ids from the data. Say "unknown" where the data is silent, never a 0. A "works"/"doesNot" claim needs at least two posts behind it, and a format\'s multiple needs at least three (null otherwise): a couple of runaway posts are luck, not a pattern. For every "works" claim, say WHY it worked as its driver, the way a sharp friend in the industry would: "skill" (something they do well that travels anywhere: how they talk to camera, comic timing, editing pace, storytelling, a format they own), "routine" (their real life on repeat: a city they live in, a sport they do every week; only when at least three of their posts show it) or "circumstance" (a one-off: a trip, a concert, a trend they rode, a collab, a lucky moment). A concert post that blew up is not "post concerts" unless they are at concerts all the time; London pans are not a plan unless London is their everyday. For each, "travels" is the part they can repeat on an ordinary day. Put standout posts driven by circumstance in "oneOffs" with why and what travels, never in "works".\n\n${EXPERT_READ}\n\n "strengths" are the two or three things they are genuinely good at wherever they are, each seen in at least two posts: that is what a plan is built on. A strength can be about them as a person (their humor, how they talk to camera, their look, a relationship people love seeing) when the cards' them blocks show people come for that, not only a topic or a format. Do not invent visuals: you may describe how a post looks ONLY from the watched cards; everything else is captions, transcripts and numbers. The person (persona.look, voice, humor, presence, world, cares) comes ONLY from the cards' "them" and "aFriendWouldNotice" blocks, summarised across posts the way a friend who watched everything would say it, never from a single post and never a guess about age, ethnicity, body or health; leave a field out when the cards are silent.${args.reason === "onboarding" ? "" : " This is a rewrite: the previous dossier, their house rules, their notes and their taste are below. A house rule or a note from them beats anything you inferred. Keep what still holds, change what the new posts contradict, and never keep a claim they corrected."}\nOutput ONLY JSON matching this shape:\n${DOSSIER_JSON_SHAPE}`;
    const watchedCards = cards.filter((c) => c.depth === "watch").slice(0, 40);
    const theySaid = args.said ? `\n\nThey just told you, in their words: ${JSON.stringify(clip(args.said, 400))}. That beats anything you inferred: no "works", strength, keyword or lane may contradict it. If a format that works was about something they now don't want, keep the format and say what else it could carry.` : "";
    const context = args.reason === "onboarding" ? theySaid : `${theySaid}\n\nPrevious dossier (version ${learn.dossierVersion}):\n${JSON.stringify(learn.dossier)}\n\nHouse rules, verbatim:\n${JSON.stringify(learn.rules)}\n\nThings they told you:\n${JSON.stringify(learn.notes)}\n\nTheir taste (what they took / passed on):\n${JSON.stringify(learn.taste)}\n\nIdeas of yours they posted this month:\n${JSON.stringify(learn.postedIdeas)}`;
    const user = `Creator handles: ${JSON.stringify(creator.handles)}\nTheir sentence about what they make: ${JSON.stringify(creator.niche)}\nMode: ${mode} (posts read: ${posts}, baseline median views of last 20: ${baseline ?? "unknown"})\nTheir usual across these posts: ${JSON.stringify(usual)}\n\nPosts (newest first; savesPer1k, sharesPer1k and commentsPer1k are per 1,000 views; null means not reported):\n${JSON.stringify(digest)}\n\nWatched cards (${watchedCards.length}; these are the only posts you may describe visually):\n${JSON.stringify(watchedCards)}${context}`;
    const spec = REGISTRY.writer;
    let result = await callModel(ctx, { creatorId: creator._id, purpose: args.reason === "onboarding" ? "learn_creator" : "learn_creator_weekly", model: spec.primary, messages: [{ role: "system", content: system }, { role: "user", content: user }], temperature: 0.3, maxTokens: 3000, apiKey: process.env.OPENROUTER_API_KEY ?? "" });
    if (!result.ok) result = await callModel(ctx, { creatorId: creator._id, purpose: "learn_creator_fallback", model: spec.fallback, messages: [{ role: "system", content: system }, { role: "user", content: user }], temperature: 0.3, maxTokens: 3000, apiKey: process.env.OPENROUTER_API_KEY ?? "" });
    if (!result.ok) return { ok: false, reason: `dossier synthesis failed: ${result.reason}` };

    let parsed = parseDossier(result.content, { readFrom: readFrom as never, mode, facts });
    /**
     * ⭐ One retry with a bigger answer budget, because the failure mode here is length,
     * not competence: the first live creator's dossier came back cut off mid-object twice.
     * Onboarding is a one-shot for a real person, and a creator with no dossier gets no
     * first read and no ideas, so it is worth one more call before giving up.
     */
    if (!parsed.ok) {
      console.warn(`[ingest] dossier retry after: ${parsed.error}`);
      const retry = await callModel(ctx, { creatorId: creator._id, purpose: "learn_creator_retry", model: spec.primary, messages: [{ role: "system", content: system }, { role: "user", content: `${user}\n\nYour previous answer was cut off before the JSON closed. Answer again, complete and valid, and keep every string short.` }], temperature: 0.2, maxTokens: 4500, apiKey: process.env.OPENROUTER_API_KEY ?? "" });
      if (retry.ok) parsed = parseDossier(retry.content, { readFrom: readFrom as never, mode, facts });
    }
    if (!parsed.ok) return { ok: false, reason: `dossier did not validate: ${parsed.error}` };
    const stored = await ctx.runMutation(internal.onboarding.ingest.writeDossier, { creatorId: creator._id, dossier: parsed.dossier, mode, epoch: creator.memoryEpoch ?? 0 });
    if (!stored.stored) return { ok: false, reason: "memory changed during synthesis" };
    // Favorites are offered by text a little after her first read, from this read, and only if they
    // didn't name any themselves (no search, no spend, when they already told us).
    if (args.reason === "onboarding") await ctx.scheduler.runAfter(OFFER.afterReadMs, internal.onboarding.suggest.offerPicks, { creatorId: creator._id, attempt: 0 });

    /**
     * Sprint 4d — lane drift. A lane that was right in March is wrong in September, and
     * everything downstream reads these keywords. Asked ONCE per rewrite, and only when most
     * of the lane has actually moved; a keyword or two shifting is not a change of subject.
     */
    // Not after a correction: they just told her what changed; asking "is that a phase?" is not listening.
    if (args.reason === "weekly") {
      const before = ((creator.dossier as { keywords?: string[] } | undefined)?.keywords ?? []).map(String);
      const after = ((parsed.dossier as { keywords?: string[] } | undefined)?.keywords ?? []).map(String);
      if (before.length >= 3 && driftShare(before, after) >= LANE.driftShare) {
        const fresh = after.filter((k) => !before.map((b) => b.toLowerCase()).includes(k.toLowerCase())).slice(0, 3);
        await ctx.runMutation(internal.onboarding.lane.stashRead, { creatorId: creator._id, token: `drift-${Date.now().toString(36)}`, keywords: after });
        await ctx.runMutation(internal.onboarding.ingest.noteDriftAsked, { creatorId: creator._id, fresh });
      }
    }
    return { ok: true };
  },
});

export const learnInputs = internalQuery({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<{ dossier: unknown; dossierVersion: number; rules: string[]; notes: string[]; taste: { likes: string[]; dislikes: string[] }; postedIdeas: string[] } | null> => {
    let c = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    if (!c) return null;
    c = await separatedCreator(ctx, c);
    const directives = (await ctx.db.query("directives").withIndex("by_creator_and_active", (q) => q.eq("creatorId", a.creatorId).eq("active", true)).collect()) as Doc<"directives">[];
    const ideas = (await ctx.db.query("ideas").withIndex("by_creator_status", (q) => q.eq("creatorId", a.creatorId).eq("status", "posted")).take(20)) as Doc<"ideas">[];
    return {
      dossier: c.dossier ?? null,
      dossierVersion: c.dossierVersion ?? 0,
      rules: directives.map((d) => d.verbatim),
      notes: (c.notes ?? []).filter((n) => !n.tombstonedAt && (!n.expiresHint || n.expiresHint > Date.now())).map((n) => n.text),
      taste: summarize((c.affinities ?? []) as Affinity[], Date.now(), 6),
      postedIdeas: ideas.map((i) => (i.version as { hook?: string } | undefined)?.hook ?? clip(i.messageText, 80)),
    };
  },
});

/** Extract the JSON object from a completion (models wrap it in fences) and validate. */
/**
 * An off-list word in one field ("viewsTrend": "rising", a cut of "2-3s") is not a reason to throw
 * away the whole read and redo it: live 2026-09-29, two real accounts lost their profile that way,
 * three full retries each. Anything outside a closed choice becomes "unknown"; a malformed list item
 * is dropped. Everything else is still Zod's to judge. Pure.
 */
export function coerceDossier(o: Record<string, unknown>): Record<string, unknown> {
  const pick = (v: unknown, allowed: readonly string[]) => (typeof v === "string" && allowed.includes(v.trim().toLowerCase()) ? v.trim().toLowerCase() : "unknown");
  const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
  const out: Record<string, unknown> = { ...o };
  const persona = obj(o.persona);
  if (persona) out.persona = { ...persona, register: pick(persona.register, ["casual", "expert", "comic", "calm", "hype", "mixed"]), onCamera: pick(persona.onCamera, ["face", "voice", "hands", "text", "mixed"]) };
  const fp = obj(o.fingerprint);
  if (fp) {
    const cut = typeof fp.medianCutSeconds === "number" ? fp.medianCutSeconds : Number.parseFloat(String(fp.medianCutSeconds));
    const conf = Number(fp.confidence);
    out.fingerprint = { ...fp, opening: pick(fp.opening, ["text-first", "speech-first", "visual-first", "mixed"]), medianCutSeconds: Number.isFinite(cut) && cut > 0 ? cut : "unknown", confidence: Number.isFinite(conf) ? Math.max(0, Math.min(1, conf)) : 0 };
  }
  const tr = obj(o.trajectory);
  if (tr) out.trajectory = { ...tr, postsPerWeekTrend: pick(tr.postsPerWeekTrend, ["up", "flat", "down"]), viewsTrend: pick(tr.viewsTrend, ["up", "flat", "down"]), breaks: Array.isArray(tr.breaks) ? tr.breaks : [] };
  const sources = ["follows", "sounds", "linkInBio", "admired", "collections", "highlights", "stated", "posts", "captions", "transcripts"];
  if (Array.isArray(o.interests)) out.interests = o.interests.filter((i) => sources.includes(String(obj(i)?.source)));
  // A format's multiple written as text ("2.5×", live 2026-11-04) is a number; anything else is unknown (null),
  // never a reason to throw the whole read away.
  if (Array.isArray(o.formatsUsed)) out.formatsUsed = (o.formatsUsed as unknown[]).map((f) => {
    const r = obj(f);
    if (!r) return f;
    const m = typeof r.medianMultiple === "number" ? r.medianMultiple : Number.parseFloat(String(r.medianMultiple ?? ""));
    return { ...r, medianMultiple: Number.isFinite(m) ? m : null };
  });
  for (const k of ["works", "doesNot"] as const) if (Array.isArray(o[k])) out[k] = (o[k] as unknown[]).filter((c) => typeof obj(c)?.claim === "string" && Array.isArray(obj(c)?.evidencePostIds) && (obj(c)!.evidencePostIds as unknown[]).length > 0);
  // Over-long text is trimmed, never a reason to reject the read (the same live day: an interest's evidence at 150 chars).
  const clipTo = (v: unknown, n: number) => (typeof v === "string" && v.length > n ? `${v.slice(0, n - 1)}…` : v);
  const p2 = obj(out.persona);
  if (p2) out.persona = { ...p2, summary: clipTo(p2.summary, 400), whyTheyPost: clipTo(p2.whyTheyPost, 200), look: clipTo(p2.look, 200), voice: clipTo(p2.voice, 200), humor: clipTo(p2.humor, 160), presence: clipTo(p2.presence, 160), world: clipTo(p2.world, 200), cares: clipTo(p2.cares, 160) };
  if (Array.isArray(out.interests)) out.interests = (out.interests as Array<Record<string, unknown>>).map((i) => ({ ...i, evidence: clipTo(i.evidence, 120) }));
  const aud = obj(o.audience);
  if (aud) out.audience = { ...aud, whoComments: clipTo(aud.whoComments, 200), asks: Array.isArray(aud.asks) ? aud.asks.slice(0, 5) : [], arguesAbout: Array.isArray(aud.arguesAbout) ? aud.arguesAbout.slice(0, 3) : [] };
  const fp2 = obj(out.fingerprint);
  if (fp2) out.fingerprint = { ...fp2, textStyle: clipTo(fp2.textStyle, 120), energy: clipTo(fp2.energy, 80), settings: Array.isArray(fp2.settings) ? fp2.settings.slice(0, 5) : [] };
  const voice = obj(o.voice);
  if (voice) out.voice = { ...voice, sampleLines: Array.isArray(voice.sampleLines) ? voice.sampleLines.slice(0, 5) : [], avoid: Array.isArray(voice.avoid) ? voice.avoid.slice(0, 5) : [] };
  for (const k of ["works", "doesNot"] as const) if (Array.isArray(out[k])) out[k] = (out[k] as Array<Record<string, unknown>>).map((c) => ({ ...c, claim: clipTo(c.claim, 200) }));
  // Why it worked (2026-10-01): an unknown driver is dropped (the claim stays); strengths and one-offs are trimmed, never a rejection.
  if (Array.isArray(out.works)) out.works = (out.works as Array<Record<string, unknown>>).map((c) => ({ ...c, driver: ["skill", "routine", "circumstance"].includes(String(c.driver)) ? c.driver : undefined, travels: typeof c.travels === "string" ? clipTo(c.travels, 160) : undefined }));
  if (Array.isArray(o.strengths)) out.strengths = (o.strengths as unknown[]).map(obj).filter((x): x is Record<string, unknown> => Boolean(x && typeof x.skill === "string" && Array.isArray(x.evidencePostIds) && x.evidencePostIds.length)).slice(0, 4).map((x) => ({ skill: clipTo(x.skill, 120), how: clipTo(typeof x.how === "string" ? x.how : "", 160), evidencePostIds: (x.evidencePostIds as unknown[]).map(String) }));
  if (Array.isArray(o.oneOffs)) out.oneOffs = (o.oneOffs as unknown[]).map(obj).filter((x): x is Record<string, unknown> => Boolean(x && typeof x.postId === "string" && typeof x.why === "string")).slice(0, 4).map((x) => ({ postId: x.postId, why: clipTo(x.why, 160), travels: clipTo(typeof x.travels === "string" ? x.travels : "nothing", 160) }));
  if (Array.isArray(o.triedAndAbandoned)) out.triedAndAbandoned = (o.triedAndAbandoned as Array<Record<string, unknown>>).map((t) => ({ ...t, what: clipTo(t.what, 120) }));
  return out;
}

export function parseDossier(content: string, fill: { readFrom: Record<string, number | boolean>; mode: "full" | "thin" | "newCreator"; facts?: { postsRead: number; watched: number } }): { ok: true; dossier: unknown } | { ok: false; error: string } {
  const m = content.match(/\{[\s\S]*\}/);
  if (!m) return { ok: false, error: "no JSON object in completion" };
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(m[0]) as Record<string, unknown>;
  } catch (e) {
    return { ok: false, error: `JSON parse: ${String(e)}` };
  }
  const candidate = coerceDossier({ version: 0, rewrittenAt: new Date().toISOString(), readFrom: fill.readFrom, mode: fill.mode, ...obj });
  const r = DossierSchema.safeParse(candidate);
  if (!r.success) return { ok: false, error: r.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  const rf = fill.readFrom as { tiktokPosts?: number; instagramPosts?: number; watched?: number };
  return { ok: true, dossier: honestDossier(r.data, fill.facts ?? { postsRead: Number(rf.tiktokPosts ?? 0) + Number(rf.instagramPosts ?? 0), watched: Number(rf.watched ?? 0) }) };
}

/**
 * One question about drift, at most once per rewrite. The message is hers to send from the
 * weekly review path; this records that it is due and keeps the ask idempotent.
 */
export const noteDriftAsked = internalMutation({
  args: { creatorId: v.id("creators"), fresh: v.array(v.string()) },
  handler: async (ctx, a): Promise<{ asked: boolean }> => {
    const c = (await ctx.db.get(a.creatorId)) as Doc<"creators"> | null;
    if (!c) return { asked: false };
    const week = 7 * 86_400_000;
    if (c.laneDriftAskedAt && Date.now() - c.laneDriftAskedAt < week) return { asked: false };
    await ctx.db.patch(a.creatorId, { laneDriftAskedAt: Date.now(), updatedAt: Date.now() });
    const words = a.fresh.slice(0, 2).join(" and ") || "something new";
    await ctx.runMutation(internal.core.messages.send, {
      creatorId: a.creatorId,
      surface: "telegram",
      body: `you've been posting more ${words} than usual for a few weeks. want me to widen your lane to include it, or is that a phase?`,
      dedupeKey: `lanedrift:${new Date().toISOString().slice(0, 10)}`,
      proactive: true,
      kind: "status",
      buttons: [{ id: `lanedrift:widen:yes`, label: "widen it" }, { id: `lanedrift:widen:no`, label: "just a phase" }],
    });
    return { asked: true };
  },
});
