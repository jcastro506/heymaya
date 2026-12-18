/**
 * Sound signals (plan §13.8 rail "sound: rising and used by ≥ 1 lane account", §4).
 * Once a day, fleet-wide: every sound seen on two or more distinct lane accounts in the
 * last seven days (the sampler's admired accounts and the sweep's keyword tops, which
 * both record the clip id on observations) becomes a `sound` signal for the creators
 * whose lane it came from. The scout may look the sound up (sound_info, sound_videos)
 * before judging; nothing here calls the vendor.
 */

import { v } from "convex/values";
import { internalAction, internalQuery, type ActionCtx } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { THRESHOLDS } from "../config/thresholds";
import { lanePosts, scheduleFor } from "./discovery";
import { delayFor, eligible, regionFor } from "../lib/discovery";
import { HOURLY_SPREAD_MS } from "../core/fanout";
import { normalizeHandle } from "../reads/key";

export const MIN_ACCOUNTS = 2;
const WEEK_MS = 7 * 86_400_000;

export interface RisingSound {
  clipId: string;
  accounts: string[];
  posts: Array<{ url: string; authorHandle: string; views: number; keywords: string[] }>;
}

/** Pure: group observations by sound, keep the ones two or more distinct accounts used. */
export function risingSounds(
  obs: Array<{ clipId?: string; authorHandle: string; url: string; views: number; keywords: string[] }>,
): RisingSound[] {
  const by = new Map<string, RisingSound>();
  const accounts = new Set<string>();
  const links = new Set<string>();
  for (const o of obs) {
    if (!o.clipId || !o.authorHandle || !o.url) continue;
    const author = normalizeHandle(o.authorHandle);
    const key = o.clipId + ":" + author;
    const link = o.url.split(/[?#]/)[0];
    const cur = by.get(o.clipId) ?? { clipId: o.clipId, accounts: [], posts: [] };
    if (!accounts.has(key)) {
      accounts.add(key);
      cur.accounts.push(author);
    }
    if (!links.has(link)) {
      links.add(link);
      cur.posts.push({ url: link, authorHandle: author, views: o.views, keywords: o.keywords });
    }
    by.set(o.clipId, cur);
  }
  return Array.from(by.values())
    .filter((s) => s.accounts.length >= MIN_ACCOUNTS)
    .sort((a, b) => b.accounts.length - a.accounts.length);
}

/** The fields the sound passes read, from one page of the week's observations (sounds with a clip only). */
export type SoundObservation = {
  region?: string;
  platform: string;
  clipId: string;
  authorHandle: string;
  url: string;
  views: number;
  keywords: string[];
  createTime: number;
};

/**
 * One page of the week's observations. The week is read in pages because the whole of it is larger than one
 * function may read (2026-11-12: dev passed Convex's 16 MB limit and the daily trends and sound jobs crashed;
 * a few dozen creators' sampled accounts reach the same size).
 */
export const observationPage = internalQuery({
  args: { since: v.number(), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, a): Promise<{ rows: SoundObservation[]; cursor: string; done: boolean }> => {
    const page = await ctx.db
      .query("observations")
      .withIndex("by_sampledAt", (q) => q.gte("sampledAt", a.since))
      .order("desc")
      .paginate({ cursor: a.cursor, numItems: OBS_PAGE });
    const rows = (page.page as Doc<"observations">[])
      .filter((r) => r.clipId && !r.paidPromotion && r.createTime >= a.since && r.platform === "tiktok")
      .map((r) => ({
        region: r.region,
        platform: r.platform,
        clipId: r.clipId!,
        authorHandle: r.authorHandle,
        url: r.url,
        views: r.views,
        keywords: r.keywords,
        createTime: r.createTime,
      }));
    return { rows, cursor: page.continueCursor, done: page.isDone };
  },
});

/** Rows per page: well under the read limit at observations' size (~1 KB each). */
export const OBS_PAGE = 1500;
/** Only the optional global trend shortlist uses this sample. Each creator's
 * actual sound signals come from their own indexed sources below. */
export async function weekSoundObservations(ctx: ActionCtx, now: number): Promise<SoundObservation[]> {
  const out: SoundObservation[] = [];
  let cursor: string | null = null;
  const seen = new Set<string>();
  for (let page = 0; page < 20; page++) {
    const r: { rows: SoundObservation[]; cursor: string; done: boolean } = await ctx.runQuery(
      internal.scout.sounds.observationPage,
      { since: now - WEEK_MS, cursor },
    );
    for (const o of r.rows) {
      if (!o.keywords.length || o.createTime > now) continue;
      const key = JSON.stringify([o.region, o.keywords, o.clipId, o.authorHandle]);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(o);
      if (out.length >= 6000) return out;
    }
    if (r.done) break;
    cursor = r.cursor;
  }
  return out;
}

/** One transaction reads this creator's current interests and publishes
 * only when two different accounts they actually follow or searched for
 * used the sound. Unrelated niches cannot corroborate each other. */
export const runFor = internalMutation({
  args: { creatorId: v.id("creators"), now: v.number() },
  handler: async (ctx, { creatorId, now }): Promise<{ sounds: number; written: number }> => {
    const row = await scheduleFor(ctx, creatorId);
    if (!row || !eligible(row)) return { sounds: 0, written: 0 };
    const posts = await lanePosts(ctx, creatorId, now, { days: 7, watched: true, perTopic: 48 });
    const sounds = risingSounds(posts).slice(0, 3);
    if (!sounds.length) return { sounds: 0, written: 0 };
    const recent = await ctx.db
      .query("signals")
      .withIndex("by_creator_sound", (q) =>
        q
          .eq("creatorId", creatorId)
          .eq("kind", "sound")
          .gte("createdAt", now - WEEK_MS),
      )
      .take(40);
    let written = 0;
    for (const sound of sounds) {
      if (recent.some((s) => s.clipId === sound.clipId)) continue;
      const top = [...sound.posts].sort((a, b) => b.views - a.views)[0];
      const handles = sound.accounts
        .slice(0, 4)
        .map((h) => "@" + h)
        .join(", ");
      const detail =
        sound.accounts.length +
        " accounts in their searches or watchlist used this sound this week (" +
        handles +
        "). " +
        top.views.toLocaleString() +
        " views by @" +
        top.authorHandle +
        " " +
        top.url;
      await ctx.db.insert("signals", {
        creatorId,
        kind: "sound",
        sourcePostIds: sound.posts.map((p) => p.url.split("/").pop() ?? p.url).slice(0, 5),
        clipId: sound.clipId,
        score: 1 + sound.accounts.length * 0.5,
        corroboration: { accounts: sound.accounts.length, soundRising: true },
        verdict: "pending",
        url: top.url,
        detected: detail,
        why: detail,
        searchRegion: regionFor(row.timezone, row.discoveryRegion),
        thresholdsVersion: THRESHOLDS.version,
        createdAt: now,
      });
      written++;
    }
    return { sounds: sounds.length, written };
  },
});

export const run = internalAction({
  args: { cursor: v.optional(v.string()), now: v.optional(v.number()) },
  handler: async (ctx, a): Promise<{ creators: number }> => {
    const now = a.now ?? Date.now();
    const { ids, next } = await ctx.runQuery(internal.scout.readback.creatorsPage, { cursor: a.cursor });
    if (next) await ctx.scheduler.runAfter(0, internal.scout.sounds.run, { cursor: next, now });
    for (const creatorId of ids)
      await ctx.scheduler.runAfter(delayFor("sound:" + creatorId, HOURLY_SPREAD_MS), internal.scout.sounds.runFor, {
        creatorId,
        now,
      });
    return { creators: ids.length };
  },
});
