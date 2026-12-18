/**
 * The readback (plan §6 Sprint 4, §21.5; every 6 h since B1): refresh the creator's own posts
 * and metrics, recompute multiples, and turn a post crossing 3× their baseline
 * into a `win` signal so she can say something while it is happening. Idea matching
 * (§13.5, the `match-post` skill) attaches here next.
 */

import { enabledPlatforms } from "../config/platforms";
import { v } from "convex/values";
import { internalAction, internalQuery } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { THRESHOLDS } from "../config/thresholds";
import { delayFor,eligible,PAGE_INTERESTS } from "../lib/discovery";
import { scheduleFor } from "./discovery";
import { addNoticed, type NewCandidate } from "../core/editor";
import { HOURLY_SPREAD_MS } from "../core/fanout";
import { connectionFor } from "../connections/access";
import { cardMatches, observedPosts } from "../onboarding/watch";
import { readbackSource, WIN_MULTIPLE } from "./gate";

export { WIN_MULTIPLE };

export const creatorsPage=internalQuery({
  args:{cursor:v.optional(v.string()),withDossier:v.optional(v.boolean())},
  handler:async(ctx,a):Promise<{ids:Id<"creators">[];next?:string}>=>{
    const page=await ctx.db.query("schedule").withIndex("by_paired_status",q=>q.eq("paired",true))
      .paginate({numItems:PAGE_INTERESTS,cursor:a.cursor??null});
    return {ids:page.page.filter(row=>eligible(row) && (!a.withDossier || row.hasDossier)).map(row=>row.creatorId),next:page.isDone?undefined:page.continueCursor};
  },
});

export const current=internalQuery({
  args:{creatorId:v.id("creators")},
  handler:async(ctx,a)=>{
    const row=await scheduleFor(ctx,a.creatorId);
    return row && eligible(row)?{id:row.creatorId,handles:row.handles}:null;
  },
});

export const writeWins = internalMutation({
  args: { creatorId: v.id("creators"), now: v.number() },
  handler: async (ctx, a): Promise<{ written: number }> => {
    const c=await ctx.db.get(a.creatorId);
    if (!c) return {written:0};
    const conn=c.beta ? await connectionFor(ctx,c._id) : null;
    const visible=c.beta ? await observedPosts(ctx,c,conn) : (p:Doc<"ownPosts">)=>p;
    const posts = (await ctx.db.query("ownPosts").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).order("desc").take(20)) as Doc<"ownPosts">[];
    let written = 0;
    for (const raw of posts) {
      const p=visible(raw);
      if (!p) continue;
      const ageHours = (a.now - p.createTime) / 3_600_000;
      // Sprint 4e: a win is judged on reach where the account is connected, and says so.
      const onReach = p.reachMultiple !== undefined;
      const mult = p.reachMultiple ?? p.multiple;
      if (mult === undefined || mult < WIN_MULTIPLE || ageHours > 7 * 24 || ageHours<0) continue;
      const existing=await ctx.db.query("signals").withIndex("by_creator_post",q=>q.eq("creatorId",a.creatorId).eq("sourcePostIds",[p.postId])).take(5);
      if(existing.some(s=>s.kind==="win")) continue;
      const source=c.beta ? await readbackSource(c,conn,p,"win",a.now) : null;
      if (c.beta && !source) continue;
      await ctx.db.insert("signals", {
        creatorId: a.creatorId,
        kind: "win",
        sourcePostIds: [p.postId],
        postRevision: source?.revision,
        score: mult,
        corroboration: { accounts: 0, soundRising: false },
        verdict: "pending",
        url: p.url,
        detected: onReach && p.connected?.reach != null
          ? `their own post reached ${p.connected.reach.toLocaleString()} people, ${mult}× their normal reach (connected; ${p.metrics.views.toLocaleString()} views, ${Math.round(ageHours)}h old); ${p.url}`
          : `their own post is at ${mult}× their normal (${p.metrics.views.toLocaleString()} views, ${Math.round(ageHours)}h old); ${p.url}`,
        why: onReach && p.connected?.reach != null
          ? `their own post reached ${p.connected.reach.toLocaleString()} people, ${mult}× their normal reach (connected; ${p.metrics.views.toLocaleString()} views, ${Math.round(ageHours)}h old); ${p.url}`
          : `their own post is at ${mult}× their normal (${p.metrics.views.toLocaleString()} views, ${Math.round(ageHours)}h old); ${p.url}`,
        thresholdsVersion: THRESHOLDS.version,
        createdAt: a.now,
      });
      written += 1;
    }
    return { written };
  },
});

/**
 * Pure (2026-10-21): the day after they post, an honest read is a candidate for her one text. A tester asked
 * "what do you think" about a post that did 0.41× her usual and got cheering; a friend who knows TikTok says
 * what worked and the one thing to try. Wins (3×+) have their own path; this is every other post, once.
 */
export function postReadCandidate(p: Pick<Doc<"ownPosts">, "postId" | "url" | "caption" | "createTime" | "multiple" | "reachMultiple" | "metrics">, card: unknown, now: number): NewCandidate | null {
  const ageH = (now - p.createTime) / 3_600_000;
  const mult = p.reachMultiple ?? p.multiple;
  if (ageH < 18 || ageH > 48 || mult === undefined || mult >= WIN_MULTIPLE) return null;
  const how = mult >= 1.3 ? "above their usual" : mult >= 0.8 ? "about their usual" : "below their usual";
  const saw = card && typeof card === "object" ? JSON.stringify(card).slice(0, 400) : "";
  return {
    id: `post_read:${p.postId}`, kind: "post_read", sourceKey: `post_read:${p.postId}`, base: 3, ttlMs: 30 * 3_600_000, link: p.url,
    summary: `their post from yesterday ("${p.caption.split("\n")[0].slice(0, 70)}") is doing ${how} (${p.metrics.views.toLocaleString()} views, ${mult}× their normal)${saw ? `; what you saw in it: ${saw}` : ""}`,
  };
}

export const noticePostRead = internalMutation({
  args: { creatorId: v.id("creators"), now: v.number() },
  handler: async (ctx, a): Promise<{ added: boolean }> => {
    const c=await ctx.db.get(a.creatorId);
    if (!c) return {added:false};
    const conn=c.beta ? await connectionFor(ctx,c._id) : null;
    const visible=c.beta ? await observedPosts(ctx,c,conn) : (p:Doc<"ownPosts">)=>p;
    const posts = (await ctx.db.query("ownPosts").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).order("desc").take(10)) as Doc<"ownPosts">[];
    const reads = (await ctx.db.query("ownPostReads").withIndex("by_creator", (q) => q.eq("creatorId", a.creatorId)).order("desc").take(20)) as Doc<"ownPostReads">[];
    for (const raw of posts) {
      const p=visible(raw);
      if (!p) continue;
      const card=reads.find(r=>r.ownPostId===p._id && (!c.beta || (r.depth==="watch" && cardMatches(p,r.card))))?.card;
      const cand = postReadCandidate(p, card ?? null, a.now);
      if (!cand) continue;
      const source=c.beta ? await readbackSource(c,conn,p,"post_read",a.now) : null;
      if (c.beta && !source) continue;
      return await addNoticed(ctx, a.creatorId, source ? {...cand,postSource:source} : cand, a.now);
    }
    return { added: false };
  },
});

/**
 * Every six hours, one action per paired creator, spread over the hour (core/fanout, S0). It used to loop every
 * creator inside one action: a creator's pass reads their posts, watches up to three new ones, scores predictions
 * and asks the model which idea they made, 30–90 s each, so the ten-minute limit cut it off at about 10–20 people
 * and everyone after them silently stopped being read (2026-11-12, found while simulating many creators).
 */
export const run = internalAction({
  args:{cursor:v.optional(v.string()),scheduledAt:v.optional(v.number())},
  handler:async(ctx,a):Promise<{creators:number}>=>{
    const now=a.scheduledAt??Date.now();
    const bucket=String(Math.floor(now/(6*3_600_000)));
    const {ids,next}=await ctx.runQuery(internal.scout.readback.creatorsPage,{cursor:a.cursor});
    if(next) await ctx.scheduler.runAfter(0,internal.scout.readback.run,{cursor:next,scheduledAt:now});
    for(const id of ids) await ctx.scheduler.runAfter(delayFor(id,HOURLY_SPREAD_MS),internal.scout.readback.runOne,{creatorId:id,bucket,now});
    return {creators:ids.length};
  },
});

/** One creator's readback: their new posts read, watched and remembered; wins, predictions and matched ideas. */
export const runOne = internalAction({
  args: { creatorId: v.id("creators"), bucket: v.string(), now: v.number() },
  handler: async (ctx, a): Promise<{ wins: number; failed: boolean }> => {
    const c=await ctx.runQuery(internal.scout.readback.current,{creatorId:a.creatorId});
    if (!c) return { wins: 0, failed: false };
    const now = Math.max(a.now,Date.now());
    try {
      for (const platform of enabledPlatforms()) {
        const handle = c.handles[platform];
        if (!handle) continue;
        const r = await ctx.runAction(internal.reads.read.read, { kind: "account.posts", params: { platform, handle, sort: "latest", slot: `readback-${a.bucket}` }, creatorId: c.id });
        const fresh=await ctx.runQuery(internal.scout.readback.current,{creatorId:a.creatorId});
        if(!fresh || fresh.handles[platform]!==handle) return {wins:0,failed:false};
        const posts = Array.isArray(r.value) ? r.value : [];
        const up = await ctx.runMutation(internal.onboarding.ingest.upsertOwnPosts, { creatorId: c.id, posts, now:r.fetchedAt, handle });
        // 2026-09-07: her picture of them froze at onboarding; every new post is watched too,
        // so the person she knows keeps up with the person posting. A failed watch is a card
        // marked degraded, never a missing post.
        for (const ownPostId of up.insertedIds.slice(0, 3)) {
          try { await ctx.runAction(internal.onboarding.watch.watchPost, { creatorId: c.id, ownPostId }); } catch (err) { console.error(`[readback] watch failed: ${String(err).slice(0, 120)}`); }
          try { await ctx.runAction(internal.agent.postMemory.indexPost, { creatorId: c.id, ownPostId }); } catch (err) { console.error(`[readback] post memory failed: ${String(err).slice(0, 120)}`); }
          // §24: a viewer's line within the hour of noticing, from the card she just made.
          try { await ctx.runAction(internal.agent.cadence.sawIt, { creatorId: c.id, ownPostId, now }); } catch (err) { console.error(`[readback] saw-it failed: ${String(err).slice(0, 120)}`); }
        }
      }
      await ctx.runMutation(internal.onboarding.ingest.computeMultiples, { creatorId: c.id });
      // Avatars for their handles and the accounts they watch, only the ones still missing.
      try { await ctx.runAction(internal.media.refreshAvatars, { creatorId: c.id }); } catch (err) { console.error(`[readback] avatars: ${String(err).slice(0, 120)}`); }
      await ctx.runMutation(internal.review.predictions.scoreDue, { creatorId: c.id, now }); // §13.6: the 48 h outcome beside the call
      const { written } = await ctx.runMutation(internal.scout.readback.writeWins, { creatorId: c.id, now });
      await ctx.runMutation(internal.scout.readback.noticePostRead, { creatorId: c.id, now });
      // §13.5: did they make one of the ideas? A judgment, per new post, against the last 14 days of ideas.
      await ctx.runAction(internal.scout.matchPost.run, { creatorId: c.id });
      return { wins: written, failed: false };
    } catch (error) {
      console.error(`[readback] ${c.id}: ${error instanceof Error ? error.message : String(error)}`);
      return { wins: 0, failed: true };
    }
  },
});
