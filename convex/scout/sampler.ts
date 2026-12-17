import { isAdCaption } from "../lib/disclosures";
export { isAdCaption } from "../lib/disclosures";
import { clip } from "../lib/clip";
/**
 * The tracked-account sampler (plan §13.2). Every few hours, for every distinct
 * admired handle across the fleet, read the account's recent posts once (the cache
 * shares the read), write an observation per post, keep each account's baseline,
 * and turn anything above its own normal into a `signals` row for the creators who
 * admire it. Code measures; the scout judges.
 *
 * v1 velocity: views per hour since posting, compared to the account's median
 * velocity over its last 20 posts older than 24 h. Age-bucketed pace from repeated
 * samples (§13.2) replaces this once observations accumulate.
 */

import { normalizeHandle } from "../reads/key";
import {
  countPage,
  delayFor,
  discoveryCounts,
  HOUR_MS,
  MAX_RECIPIENTS,
  PAGE_INTERESTS,
  quietSource,
  type WatchGroup,
  type WatchRow,
} from "../lib/discovery";
import { groupAccounts, member, observe, seenPost, snapshot } from "./discovery";
import type { MutationCtx } from "../_generated/server";
import { v } from "convex/values";
import { coverKey, rememberMedia } from "../media";
import { internalAction, internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { THRESHOLDS } from "../config/thresholds";
import { drillCheck, faultFor } from "../eval/faults";
import { HOURLY_SPREAD_MS } from "../core/fanout";

/**
 * Pure: the health of one pass of reads, or null when nothing was read. Down when at least half
 * the reads failed (accounts the platform retired are not an outage). `core/status` has always
 * told creators "couldn't see tiktok today" off a `scrapecreators/read` row, and nothing wrote one
 * until the outage drill looked (2026-09-24): an out-of-credits day was silent on both sides.
 */
export function readHealth(attempts: number, failed: number, gone = 0): { ok: boolean; detail: string } | null {
  if (attempts <= 0) return null;
  const real = Math.max(0, failed - gone);
  return { ok: real * 2 < attempts, detail: `${real} of ${attempts} reads failed${gone ? ` (${gone} retired)` : ""}` };
}

/** Pure: the @handles a caption tags, minus the author, lowercased, at most 5. */
export function mentionsIn(caption: string | null | undefined, author: string): string[] {
  const out = new Set<string>();
  for (const m of (caption ?? "").matchAll(/@([a-z0-9._]{2,30})/gi)) {
    const h = m[1].toLowerCase().replace(/\.$/, "");
    if (h !== author.toLowerCase()) out.add(h);
  }
  return [...out].slice(0, 5);
}

interface PostIn {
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
  clipId?: string | null;
  thumbnailUrl?: string | null;
  raw?: { is_ad?: boolean } | null;
}

const refV = v.object({ id: v.id("trackedAccounts"), creatorId: v.id("creators") });
const accountV = v.object({
  platform: v.union(v.literal("tiktok"), v.literal("instagram")),
  handle: v.string(),
  rows: v.array(refV),
});
const ownerV = v.optional(v.id("creators"));

/** Sorted by handle so thousands following one account stay close together.
 * The only unpaged call is one owner's short watch list. */
export const watchPage = internalQuery({
  args: { cursor: v.optional(v.string()), creatorId: ownerV },
  handler: async (ctx, a): Promise<{ groups: WatchGroup[]; next?: string }> => {
    const active = a.creatorId
      ? ctx.db
          .query("trackedAccounts")
          .withIndex("by_owner_status", (q) => q.eq("creatorId", a.creatorId!).eq("status", "active"))
      : ctx.db.query("trackedAccounts").withIndex("by_active_handle", (q) => q.eq("status", "active").eq("platform", "tiktok"));
    const page = await active.paginate({ numItems: PAGE_INTERESTS, cursor: a.cursor ?? null });
    return { groups: groupAccounts(page.page), next: page.isDone ? undefined : page.continueCursor };
  },
});

// A bounded diagnostic preview. The scheduled fleet job uses watchPage.
export const distinctTracked = internalQuery({
  args: { creatorId: ownerV },
  handler: async (ctx, a): Promise<WatchGroup[]> => {
    const { groups } = await ctx.runQuery(internal.scout.sampler.watchPage, a);
    const out: WatchGroup[] = [];
    for (const group of groups) {
      const rows: WatchRow[] = [];
      for (const row of group.rows) if (await member(ctx, row, group.handle, a.creatorId)) rows.push(row);
      if (rows.length) out.push({ ...group, rows });
    }
    return out;
  },
});

export const dueWatchers = internalQuery({
  args: { account: accountV, creatorId: ownerV, now: v.number() },
  handler: async (ctx, a): Promise<{ rows: WatchRow[]; quiet: boolean }> => {
    const rows: WatchRow[] = [];
    let quiet = true;
    for (const row of a.account.rows) {
      const t = await member(ctx, row, a.account.handle, a.creatorId);
      if (!t) continue;
      const slow = quietSource(t, a.now);
      if (!a.creatorId && t.lastSampledAt && a.now - t.lastSampledAt < (slow ? 23 : 5) * HOUR_MS) continue;
      if (!slow) quiet = false;
      rows.push(row);
    }
    return { rows, quiet };
  },
});

/** Retire a handle that the platform says no longer exists, and tell each creator who watched it. */
export const markGone = internalMutation({
  args: {
    ids: v.array(v.id("trackedAccounts")),
    handle: v.string(),
    platform: v.string(),
    creatorId: ownerV,
    observedAt: v.optional(v.number()),
  },
  handler: async (ctx, a): Promise<{ retired: number }> => {
    let retired = 0;
    for (const id of a.ids) {
      const row = (await ctx.db.get(id)) as Doc<"trackedAccounts"> | null;
      if (!row || row.status !== "active" || row.platform !== a.platform || normalizeHandle(row.handle) !== a.handle) continue;
      if (!(await member(ctx, { id, creatorId: row.creatorId }, a.handle, a.creatorId))) continue;
      // A single missing response can be temporary. A cached negative cannot
      // count as the second check during its own 24-hour lifetime.
      if (a.observedAt !== undefined) {
        if (row.lastSampledAt && row.lastSampledAt >= a.observedAt) continue;
        if (row.unavailableSince === undefined) {
          await ctx.db.patch(id, { unavailableSince: a.observedAt });
          continue;
        }
        if (a.observedAt - row.unavailableSince < 24 * HOUR_MS) continue;
      }
      await ctx.db.patch(id, { status: "gone" });
      retired += 1;
      // Said once per account, by the dedupe key: they chose this handle, so its
      // disappearance is theirs to know rather than a silent hole in her watching.
      await ctx.runMutation(internal.core.messages.send, {
        creatorId: row.creatorId,
        surface: "telegram",
        body: `@${a.handle} isn't up anymore, so i've stopped watching them. tell me who to watch instead and i'll pick it up.`,
        // Keyed by handle, not by row: duplicate tracked rows for one handle sent the
        // operator the same "isn't up anymore" message twice.
        dedupeKey: `gone:${a.platform}:${a.handle}`,
        proactive: true,
        kind: "status",
      });
    }
    return { retired };
  },
});

/** Write observations for one account's page and compute its baseline. Returns candidates above it. */
export const recordAccountPage = internalMutation({
  args: {
    platform: v.union(v.literal("tiktok"), v.literal("instagram")),
    handle: v.string(),
    posts: v.any(),
    now: v.number(),
    snapshotKey: v.optional(v.string()),
    simulated: v.optional(v.boolean()),
  },
  handler: async (
    ctx,
    a,
  ): Promise<{
    baseline: number | null;
    n: number;
    candidates: Array<{ postId: string; url: string; ratio: number; views: number; ageHours: number; clipId: string | null }>;
  }> => {
    return snapshot(ctx, a.snapshotKey, a.now, async () => {
      const posts = (a.posts as PostIn[]).filter(
        (p) => p.postId && p.postedAt && p.postedAt > 0 && (p.postedAt < 1e12 ? p.postedAt * 1000 : p.postedAt) <= a.now,
      );
      // Covers of posts young enough to become a breakout (and so an idea's proof), kept once.
      if (!a.simulated)
        await rememberMedia(
          ctx,
          posts
            .filter(
              (p) =>
                p.thumbnailUrl &&
                p.postedAt &&
                a.now - (p.postedAt < 1e12 ? p.postedAt * 1000 : p.postedAt) <= THRESHOLDS.breakoutMaxAgeHours * 3_600_000,
            )
            .map((p) => ({
              platform: a.platform,
              kind: "cover" as const,
              key: coverKey(a.platform, p.url, p.postId) ?? p.postId,
              url: p.thumbnailUrl!,
            })),
        );
      const rows: Array<{
        postId: string;
        url: string;
        views: number;
        ageHours: number;
        velocity: number;
        clipId: string | null;
        paid: boolean;
      }> = [];
      for (const p of posts) {
        const createTime = p.postedAt ? (p.postedAt < 1e12 ? p.postedAt * 1000 : p.postedAt) : a.now;
        const ageHours = Math.max(0.5, (a.now - createTime) / 3_600_000);
        const views = p.metrics.viewCount ?? 0;
        const url = p.url ?? (a.platform === "tiktok" ? `https://www.tiktok.com/@${a.handle}/video/${p.postId}` : "");
        rows.push({
          postId: p.postId,
          url,
          views,
          ageHours,
          velocity: views / ageHours,
          clipId: p.clipId ?? null,
          paid: Boolean(p.raw?.is_ad) || isAdCaption(p.caption),
        });
        if (!a.simulated)
          await observe(ctx, {
            platform: a.platform,
            postId: p.postId,
            authorHandle: a.handle,
            url,
            createTime,
            sampledAt: a.now,
            ageHours,
            views,
            likes: p.metrics.likeCount ?? 0,
            comments: p.metrics.commentCount ?? 0,
            shares: p.metrics.shareCount ?? 0,
            saves: p.metrics.saveCount ?? undefined,
            ...(p.caption ? { caption: clip(p.caption.split("\n")[0], 160) } : {}),
            clipId: (p as { clipId?: string | null }).clipId ?? undefined,
            keywords: [],
            source: "account.posts",
            paidPromotion: Boolean(p.raw?.is_ad) || isAdCaption(p.caption),
            ...(Boolean(p.raw?.is_ad) || isAdCaption(p.caption) ? { mentions: mentionsIn(p.caption, a.handle) } : {}),
          });
      }
      // Baseline: median velocity over the last 20 posts older than 24 h. Fewer than 8 → unknown.
      const settled = rows
        .filter((r) => !r.paid && r.ageHours >= 24)
        .sort((x, y) => y.ageHours - x.ageHours)
        .slice(-20);
      const vels = settled.map((r) => r.velocity).sort((x, y) => x - y);
      const minPosts =
        process.env.SCOUT_DEV_RELAX && process.env.ENVIRONMENT_NAME !== "production" ? 1 : THRESHOLDS.baselineMinPosts;
      const baseline = vels.length >= minPosts ? vels[Math.floor(vels.length / 2)] : null;
      // SCOUT_DEV_RELAX widens the age window so fixture posts (all old) can exercise the scout on dev; never set in production.
      const maxAge =
        process.env.SCOUT_DEV_RELAX && process.env.ENVIRONMENT_NAME !== "production"
          ? Number.MAX_SAFE_INTEGER
          : THRESHOLDS.breakoutMaxAgeHours;
      const floor =
        process.env.SCOUT_DEV_RELAX && process.env.ENVIRONMENT_NAME !== "production" ? 0 : THRESHOLDS.breakoutFloorRatio;
      const candidates =
        baseline && baseline > 0
          ? rows
              .filter((r) => !r.paid && r.ageHours <= maxAge && r.velocity / baseline >= floor)
              .map((r) => ({
                postId: r.postId,
                url: r.url,
                ratio: Number((r.velocity / baseline).toFixed(2)),
                views: r.views,
                ageHours: Number(r.ageHours.toFixed(1)),
                clipId: r.clipId,
              }))
          : [];
      return { baseline, n: vels.length, candidates: candidates.sort((x, y) => y.ratio - x.ratio).slice(0, 5) };
    });
  },
});

const candidatesV = v.array(
  v.object({
    postId: v.string(),
    url: v.string(),
    ratio: v.number(),
    views: v.number(),
    ageHours: v.number(),
    clipId: v.union(v.string(), v.null()),
  }),
);
type Candidate = { postId: string; url: string; ratio: number; views: number; ageHours: number; clipId: string | null };

async function writeFor(
  ctx: MutationCtx,
  a: { creatorId: Id<"creators">; trackedAccountId: Id<"trackedAccounts">; candidates: Candidate[]; now: number },
) {
  let written = 0;
  for (const c of a.candidates) {
    if (await seenPost(ctx, a.creatorId, c.postId)) continue;
    await ctx.db.insert("signals", {
      creatorId: a.creatorId,
      kind: "breakout",
      sourcePostIds: [c.postId],
      trackedAccountId: a.trackedAccountId,
      clipId: c.clipId ?? undefined,
      score: c.ratio,
      corroboration: { accounts: 0, soundRising: false },
      verdict: "pending",
      url: c.url,
      detected: `${c.ratio}× this account's normal at ${c.ageHours}h (${c.views.toLocaleString()} views); ${c.url}`,
      why: `${c.ratio}× this account's normal at ${c.ageHours}h (${c.views.toLocaleString()} views); ${c.url}`,
      thresholdsVersion: THRESHOLDS.version,
      createdAt: a.now,
    });
    written += 1;
  }
  return written;
}

// The local simulation injects its own candidates without a public page.
export const writeBreakouts = internalMutation({
  args: { creatorId: v.id("creators"), trackedAccountId: v.id("trackedAccounts"), candidates: candidatesV, now: v.number() },
  handler: async (ctx, a) => {
    const t = await ctx.db.get(a.trackedAccountId);
    if (!t || t.creatorId !== a.creatorId || t.status !== "active") return { written: 0 };
    return { written: await writeFor(ctx, a) };
  },
});

export const publishAccounts = internalMutation({
  args: {
    rows: v.array(refV),
    handle: v.string(),
    creatorId: ownerV,
    baseline: v.optional(v.number()),
    n: v.number(),
    now: v.number(),
    lastPostedAt: v.optional(v.number()),
    candidates: candidatesV,
  },
  handler: async (ctx, a): Promise<number> => {
    if (a.rows.length > MAX_RECIPIENTS) throw Error("watch batch too large");
    let written = 0;
    for (const row of a.rows) {
      const t = await member(ctx, row, a.handle, a.creatorId);
      if (!t || (t.lastSampledAt ?? 0) >= a.now) continue;
      await ctx.db.patch(t._id, {
        unavailableSince: undefined,
        medianPace24h: a.baseline,
        baselineN: a.n,
        lastSampledAt: a.now,
        lastPostedAt: a.lastPostedAt,
      });
      if (a.candidates.length)
        written += await writeFor(ctx, { creatorId: t.creatorId, trackedAccountId: t._id, candidates: a.candidates, now: a.now });
    }
    return written;
  },
});

export const SAMPLE_BATCH = 20;
const MAX_REPAIR_GROUPS = 2;
const ACTION_WINDOW_MS = 180_000;

// A full outage is handled by the regular cadence. A single timeout in a
// healthy batch deserves a second chance after the read lease/error expires.
// Never turn quota, authentication, permanent or malformed reads into retries.
export function retryableWatchIssue(reason: string): boolean {
  if (/HTTP 4\d\d|credits|rate limit|invalid|malformed|missing|fixture|drill|not found|unreadable|too large/i.test(reason)) return false;
  return /HTTP 5\d\d|timed?[- ]?out|in-flight wait exceeded|vendor unavailable|temporary failure|overloaded/i.test(reason);
}
export function watchRepairDelay(seed: string): number {
  return 150_000 + delayFor(seed, 90_000);
}

/** Pure: a list in chunks of `size`. */
export function chunks<T>(xs: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
}

export const run = internalAction({
  args: { slot: v.optional(v.string()), creatorId: ownerV, batch: v.optional(v.array(accountV)), cursor: v.optional(v.string()), repair: v.optional(v.boolean()) },
  handler: async (
    ctx,
    args,
  ): Promise<{
    accounts: number;
    signals: number;
    failed: number;
    gone: number;
    batches?: number;
    counts?: ReturnType<typeof discoveryCounts>;
  }> => {
    const now = Date.now();
    const slot = args.slot ?? (args.creatorId ? "onboarding" : "sample");
    const { creatorId } = args;
    let accounts = args.batch;
    if (!accounts) {
      const page = await ctx.runQuery(internal.scout.sampler.watchPage, { creatorId, cursor: args.cursor });
      accounts = page.groups;
      if (page.next) await ctx.scheduler.runAfter(0, internal.scout.sampler.run, { slot, creatorId, cursor: page.next });
      if (page.next || args.cursor || accounts.length > SAMPLE_BATCH) {
        const parts = chunks(accounts, SAMPLE_BATCH);
        for (const batch of parts) {
          const seed = batch[0].handle + ":" + batch[0].rows[0].id;
          await ctx.scheduler.runAfter(creatorId ? 0 : delayFor(seed, HOURLY_SPREAD_MS), internal.scout.sampler.run, {
            slot,
            creatorId,
            batch,
          });
        }
        return { accounts: accounts.length, signals: 0, failed: 0, gone: 0, batches: parts.length };
      }
    }
    const counts = discoveryCounts();
    let signals = 0,
      failed = 0,
      gone = 0,
      retiredSources = 0;
    let firstError = "";
    const retry: WatchGroup[] = [];
    for (const [index,acct] of accounts.entries()) {
      // Preserve the rest of a slow batch. A few network deadlines should
      // not cost the last watchers in line their entire pass.
      if (index > 0 && !creatorId && Date.now() - now >= ACTION_WINDOW_MS) {
        await ctx.scheduler.runAfter(1_000, internal.scout.sampler.run, {
          slot, batch:accounts.slice(index), repair:args.repair,
        });
        break;
      }
      if (acct.platform !== "tiktok") continue;
      const handle = normalizeHandle(acct.handle);
      const { rows, quiet } = await ctx.runQuery(internal.scout.sampler.dueWatchers, {
        account: { ...acct, handle },
        creatorId,
        now,
      });
      counts.skipped += acct.rows.length - rows.length;
      if (!rows.length) continue;
      counts.requested++;
      if (args.repair) counts.retryAttempts++;
      let sourceFailed = true;
      try {
        const r = await ctx.runAction(internal.reads.read.read, {
          kind: "account.posts",
          params: { platform: acct.platform, handle, slot: !creatorId && quiet ? "inactive" : slot },
          creatorId,
        });
        sourceFailed = false;
        countPage(counts, rows.length, r, Date.now());
        const posts = (Array.isArray(r.value) ? r.value : []) as PostIn[];
        const { baseline, n, candidates } = await ctx.runMutation(internal.scout.sampler.recordAccountPage, {
          platform: acct.platform,
          handle,
          posts,
          now: r.fetchedAt,
          snapshotKey: r.simulated ? undefined : r.key,
          simulated: r.simulated,
        });
        const lastPostedAt =
          posts
            .map((p) => (p.postedAt ? (p.postedAt < 1e12 ? p.postedAt * 1000 : p.postedAt) : 0))
            .reduce((m, t) => (t <= r.fetchedAt ? Math.max(m, t) : m), 0) || undefined;
        for (const part of chunks(rows, MAX_RECIPIENTS)) {
          signals += await ctx.runMutation(internal.scout.sampler.publishAccounts, {
            rows: part,
            handle,
            creatorId,
            baseline: baseline ?? undefined,
            n,
            now: r.fetchedAt,
            lastPostedAt,
            candidates,
          });
        }
        if (args.repair) counts.retryCompletions++;
      } catch (error) {
        failed++;
        if (!sourceFailed) counts.publicationFailures++;
        const detail = error instanceof Error ? error.message : String(error);
        if (!args.repair && !creatorId && retry.length < MAX_REPAIR_GROUPS && retryableWatchIssue(detail)) {
          retry.push({ ...acct, handle, rows });
        }
        firstError ||= sourceFailed ? clip(detail, 160) : "account publication failed";
        console.error("[sampler]", sourceFailed ? "read failed" : "publication failed", clip(detail, 160));
        if (sourceFailed && /HTTP 404 not found/.test(detail)) {
          retiredSources++;
          for (const part of chunks(rows, MAX_RECIPIENTS)) {
            const { retired } = await ctx.runMutation(internal.scout.sampler.markGone, {
              ids: part.map((x) => x.id),
              handle,
              platform: acct.platform,
              creatorId,
              observedAt: now,
            });
            gone += retired;
          }
        }
      }
    }
    const health = readHealth(counts.requested, failed, retiredSources);
    if (health?.ok && retry.length && counts.requested > 2 * failed) {
      // The repair uses the same membership and due checks as every other
      // pass. Never force a provider fetch. A fresher snapshot wins.
      const seed = retry[0].handle + ":" + retry[0].rows[0].id;
      await ctx.scheduler.runAfter(watchRepairDelay(seed), internal.scout.sampler.run, {
        slot, batch: retry, repair: true,
      });
      counts.retryQueued = retry.length;
    }
    if (health) {
      // A pass scoped to one creator is not the fleet's eyes: its row never makes every creator apologise.
      const fault = args.creatorId ? await faultFor(ctx, args.creatorId, "scrapecreators", { count: false }) : null;
      await ctx.runMutation(internal.core.smoke.record, {
        vendor: "scrapecreators",
        check: drillCheck(args.creatorId ? "read:creator" : "read", fault),
        ok: health.ok,
        detail: {
          job: "sampler",
          counts,
          ...(args.creatorId ? { creatorId: args.creatorId } : {}),
          summary: health.detail,
          ...(firstError ? { firstError } : {}),
        },
      });
    }
    return { accounts: counts.requested, signals, failed, gone, counts };
  },
});

/**
 * One-off repair for signals written before `url` existed on the row.
 *
 * Their URL was parsed out of `why`, and recording a verdict overwrote `why`, so the link
 * is unrecoverable from the row itself. It IS reconstructable from the post id plus the
 * handle we were watching, which is what this does. Signals it cannot repair are marked
 * dropped rather than left as candidates, because a breakout nobody can open is not an idea.
 */
export const backfillSignalUrls = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ repaired: number; unfixable: number }> => {
    const rows = (await ctx.db.query("signals").take(500)) as Doc<"signals">[];
    let repaired = 0,
      unfixable = 0;
    for (const r of rows) {
      if (r.url?.startsWith("http")) continue;
      const postId = r.sourcePostIds[0];
      const tracked = r.trackedAccountId ? ((await ctx.db.get(r.trackedAccountId)) as Doc<"trackedAccounts"> | null) : null;
      if (postId && tracked?.handle && tracked.platform === "tiktok") {
        await ctx.db.patch(r._id, { url: `https://www.tiktok.com/@${tracked.handle}/video/${postId}` });
        repaired++;
        continue;
      }
      // Nothing to link: retire it rather than let her write about a post they cannot open.
      if (r.verdict === "pending") await ctx.db.patch(r._id, { verdict: "dropped", why: "link lost before it could be used" });
      unfixable++;
    }
    return { repaired, unfixable };
  },
});
