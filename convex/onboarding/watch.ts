/**
 * Pass three of the catalogue read (plan §13.1, §14.2): watch the sampled own posts,
 * one per call, and write an `ownPostReads` card with the creator-own extension.
 * Observations only; the "why" is asked once, in the synthesis, with the numbers.
 */

import { v } from "convex/values";
import { internalAction, internalQuery, type ActionCtx } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { watchMedia, fetchMedia } from "../integrations/gemini/client";
import { recordWatch } from "../integrations/gemini/meter";
import { WATCH_MODEL, WATCH_MODEL_TOP } from "../agent/registry";

export const WATCH_CAP = 40;

export const WATCH_PROMPT = `You are watching one short video to describe HOW it is made. Observations only, never why it worked. Return STRICT JSON, no prose:
{
 "firstSecond": "what is on screen and said in second one (≤160 chars)",
 "firstThree": "and by second three; when any text lands (≤200)",
 "hook": {"spokenLine": "≤200 or ''", "onScreenText": "≤120 or 'none'", "visualDevice": "≤120", "secondsToHook": 0.0},
 "beats": [{"atSec": 0, "what": "≤120"}],
 "textOverlay": {"present": true, "style": "≤80 or 'unknown'", "timing": "first-second|later|none|unknown"},
 "sound": {"type": "trending|original-voice|music-bed|silent|unknown"},
 "pacing": {"cutsPerTenSeconds": 0, "lengthSec": 0},
 "person": {"onCamera": "face|voice|hands|text|mixed", "framing": "≤60", "setting": "≤80", "lighting": "good|flat|dark|mixed|unknown", "energy": "≤60", "relationshipToCamera": "≤100"},
 "craft": {"transitions": ["≤4"], "zooms": false, "bRoll": false, "captionStyle": "≤80", "voice": "over|on-camera|none|unknown", "cta": "≤80 or 'none'"},
 "payoff": {"present": false, "atSec": null},
 "signature": "what would identify this creator with the name hidden (≤160)",
 "generic": "what is standard for the genre here (≤120)",
 "toneObservations": {"delivery": "flat|animated|mixed|unknown", "absurdity": "none|some|high|unknown", "laughCues": false, "captionRegister": "straight|playful|unknown"},
 "them": {
   "look": "≤160: how they present on camera: style, what they wear, hair as style, their space and its state. Never age, ethnicity, body, health.",
   "voice": "≤160: how they talk: pace, register, fillers, catchphrases, an accent only in words they use, or 'no speech'",
   "humor": "≤120: the kind of funny and at whose expense (self, the platform, the subject), or 'none'",
   "presence": "≤120: eye contact, confidence, mood, how they treat the viewer (direct, ignoring, conspiratorial)",
   "world": "≤160: recurring people, pets, places, objects, bits a regular viewer would recognise",
   "cares": "≤120: what they seem to care about, from what they chose to show"
 },
 "aFriendWouldNotice": "≤200: the one thing a friend who watched this would say about THEM, not the video",
 "confidence": {"hook": 0.0, "person": 0.0, "craft": 0.0}
}
Describe only what you can actually see and hear. Empty string or 'unknown' beats a guess. In "them", never guess or mention age, ethnicity, body shape or health; describe style and manner, the way a friend would.`;

export const sampledPosts = internalQuery({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<Doc<"ownPosts">[]> => {
    const rows = (await ctx.db.query("ownPosts").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).collect()) as Doc<"ownPosts">[];
    const already = new Set(
      ((await ctx.db.query("ownPostReads").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).collect()) as Doc<"ownPostReads">[]).map((r) => r.ownPostId),
    );
    return rows.filter((r) => r.sample?.length && r.contentType === "video" && !already.has(r._id)).slice(0, WATCH_CAP);
  },
});

function usableCard(card:unknown) {
  const c = card as { firstSecond?:unknown;firstThree?:unknown }|null;
  return [c?.firstSecond,c?.firstThree].some(x=>typeof x==="string" && x.trim().length>=3 && !/^(unknown|none)$/i.test(x));
}

export const priorWatch = internalQuery({
  args:{creatorId:v.id("creators"),ownPostId:v.id("ownPosts")},
  handler:async(ctx,a):Promise<Doc<"ownPostReads">|null>=>{
    const post=await ctx.db.get(a.ownPostId);
    if (!post || post.creatorId!==a.creatorId || post.contentType!=="video") return null;
    const rows=await ctx.db.query("ownPostReads").withIndex("by_post", q=>
      q.eq("creatorId",a.creatorId).eq("ownPostId",a.ownPostId)).order("desc").take(10);
    return rows.find(r=>r.depth==="watch" && usableCard(r.card) &&
      (!r.card?.postId || r.card.postId===post.postId))??null;
  },
});

export const storeRead = internalMutation({
  args: { creatorId: v.id("creators"), ownPostId: v.id("ownPosts"), card: v.any(), depth: v.union(v.literal("read"), v.literal("watch")), model: v.string() },
  handler: async (ctx, a): Promise<Id<"ownPostReads">|null> => {
    const [creator,post]=await Promise.all([ctx.db.get(a.creatorId),ctx.db.get(a.ownPostId)]);
    if (!creator || creator.plan.status==="deleting" || !post || post.creatorId!==a.creatorId ||
        post.contentType!=="video" || (a.card?.postId && a.card.postId!==post.postId)) return null;
    if (a.depth==="watch" && !usableCard(a.card)) return null;
    const rows=await ctx.db.query("ownPostReads").withIndex("by_post", q=>
      q.eq("creatorId",a.creatorId).eq("ownPostId",a.ownPostId)).order("desc").take(10);
    const previous=rows.find(r=>r.depth==="watch" && usableCard(r.card) &&
      (!r.card?.postId || r.card.postId===post.postId));
    if (previous) return previous._id;
    const fields = {
      card: a.card, depth: a.depth,
      produced: { skillVersion: "watch-1", model: a.model, thresholdsVersion: "thresholds-0" },
      createdAt: Date.now(),
    };
    if (rows[0]) {
      if (a.depth==="watch") await ctx.db.patch(rows[0]._id,fields);
      return rows[0]._id;
    }
    return await ctx.db.insert("ownPostReads",{ creatorId:a.creatorId, ownPostId:a.ownPostId, ...fields });
  },
});

export const readsFor = internalQuery({
  args: { creatorId: v.id("creators") },
  handler: async (ctx, a): Promise<Doc<"ownPostReads">[]> =>
    (await ctx.db.query("ownPostReads").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).collect()) as Doc<"ownPostReads">[],
});

/** Watch the sample. Returns counts; failures degrade to a `read`-depth card with the reason. */
type WatchablePost = { _id: Id<"ownPosts">; platform: "tiktok" | "instagram"; url: string; postId: string; durationSec?:number; sample?: string[] };

/** One post, watched or degraded, the same way for onboarding and for every new post after (2026-09-07). */
async function watchOne(ctx: ActionCtx, args: { creatorId: Id<"creators">; post: WatchablePost; isTop: boolean; apiKey: string }): Promise<{ watched: boolean; costUsd: number }> {
  const { post, isTop, apiKey } = args;
  const already = await ctx.runQuery(internal.onboarding.watch.priorWatch,{creatorId:args.creatorId,ownPostId:post._id});
  if (already) return {watched:true,costUsd:0};
  const playable = (v:unknown) => {
    const p = v as {videoUrl?:string; postId?:string; visibility?:string; mediaType?:string} | null;
    return p?.postId===post.postId && p.visibility!=="restricted" && p.mediaType==="video" ? p.videoUrl??null : null;
  };
  const model = isTop ? WATCH_MODEL_TOP : WATCH_MODEL;
  let costUsd = 0;
  let reason = "";
  {
      try {
        // The playable URL comes from the post read; it is signed and expiring, so fetch at once.
        const info = await ctx.runAction(internal.reads.read.read, { kind: "post.info", params: { platform: post.platform, url: post.url }, creatorId: args.creatorId });
        let videoUrl = playable(info.value);
        if (!videoUrl) reason = "no playable url";
        else {
          let media = await fetchMedia(videoUrl);
          // 2026-09-07: the playable URL is signed and expires; a cached post read hours old gave a
          // 403 on re-watch. One fresh read, one more try, then it degrades honestly.
          if (!media.ok && /40[13]/.test(media.reason)) {
            const fresh = await ctx.runAction(internal.reads.read.read, { kind: "post.info", params: { platform: post.platform, url: post.url }, creatorId: args.creatorId, force:true,refreshOf:info.fetchedAt });
            videoUrl = playable(fresh.value);
            media = videoUrl ? await fetchMedia(videoUrl) : {ok:false, reason:"no playable url"};
          }
          if (!media.ok) reason = media.reason;
          else {
            const started = Date.now();
            const r = await watchMedia({ model, apiKey, prompt: WATCH_PROMPT, media: { bytes: media.bytes, mimeType: media.mimeType }, resolution: isTop ? "default" : "low" });
            costUsd += r.usage?.costUsd ?? 0;
            await recordWatch(ctx,r,{creatorId:args.creatorId,model,purpose:"watch_own",started,seconds:post.durationSec});
            if (!r.ok) reason = r.reason;
            else {
              const m = r.text.match(/\{[\s\S]*\}/);
              let card: unknown = null;
              try { card = m ? JSON.parse(m[0]) : null; } catch { card = null; }
              if (!usableCard(card)) reason = "watch returned no observations";
              else {
                const saved = await ctx.runMutation(internal.onboarding.watch.storeRead, { creatorId: args.creatorId, ownPostId: post._id, card: { ...(card as object), depth: "watch", postId: post.postId, platform: post.platform }, depth: "watch", model });
                return { watched: Boolean(saved), costUsd };
              }
            }
          }
        }
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error);
      }
      // Degraded: a read-depth card that cannot claim visuals (§14.2), with the reason kept.
      await ctx.runMutation(internal.onboarding.watch.storeRead, {
        creatorId: args.creatorId,
        ownPostId: post._id,
        card: { depth: "read", postId: post.postId, platform: post.platform, hook: { visualDevice: "unknown" }, textOverlay: { style: "unknown", timing: "unknown" }, pacing: { cutsPerTenSeconds: "unknown" }, degradedBecause: reason },
        depth: "read",
        model,
      });
    return { watched: false, costUsd };
  }
}

export const run = internalAction({
  // `max`: the first-week simulation's cap on watched posts (10 vendor credits each); absent, WATCH_CAP.
  args: { creatorId: v.id("creators"), max: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ watched: number; degraded: number; costUsd: number }> => {
    const apiKey = process.env.GOOGLE_API_KEY ?? process.env.GEMINI_API_KEY ?? "";
    if (!apiKey) return { watched: 0, degraded: 0, costUsd: 0 };
    const posts = (await ctx.runQuery(internal.onboarding.watch.sampledPosts, { creatorId: args.creatorId })).slice(0, Math.max(0, Math.min(WATCH_CAP, args.max ?? WATCH_CAP)));
    let watched = 0, degraded = 0, costUsd = 0;
    for (const post of posts) {
      const isTop = Boolean(post.sample?.includes("top") || post.sample?.includes("recent"));
      const r = await watchOne(ctx, { creatorId: args.creatorId, post: post as WatchablePost, isTop, apiKey });
      costUsd += r.costUsd;
      if (r.watched) watched += 1; else degraded += 1;
    }
    return { watched, degraded, costUsd };
  },
});

/** A new post after onboarding, watched at full resolution: it is their latest, and the one she will be asked about. */
export const watchPost = internalAction({
  args: { creatorId: v.id("creators"), ownPostId: v.id("ownPosts") },
  handler: async (ctx, args): Promise<{ watched: boolean; costUsd: number }> => {
    const apiKey = process.env.GOOGLE_API_KEY ?? process.env.GEMINI_API_KEY ?? "";
    const post = await ctx.runQuery(internal.onboarding.watch.postById, { creatorId: args.creatorId, ownPostId: args.ownPostId });
    if (!apiKey || !post || !post.url) return { watched: false, costUsd: 0 };
    return await watchOne(ctx, { creatorId: args.creatorId, post: post as WatchablePost, isTop: true, apiKey });
  },
});

export const postById = internalQuery({
  args: { creatorId: v.id("creators"), ownPostId: v.id("ownPosts") },
  handler: async (ctx, a): Promise<{ _id: Id<"ownPosts">; platform: "tiktok" | "instagram"; url: string; postId: string } | null> => {
    const p = (await ctx.db.get(a.ownPostId)) as Doc<"ownPosts"> | null;
    if (!p || p.creatorId !== a.creatorId || p.contentType !== "video") return null;
    return { _id: p._id, platform: p.platform as "tiktok" | "instagram", url: p.url, postId: p.postId };
  },
});
