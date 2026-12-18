/** Small, checkable observations. A promoted result remains the creator's post, but
 * cannot establish a typical result or settle a creative experiment.
 */
import { refreshMemory } from "../agent/refreshMemory";
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { internalQuery, type MutationCtx } from "../_generated/server";
import { mutation, internalMutation } from "../lib/functions";
import { matchOwnPost } from "./ideaActs";
import { creatorForIdentity } from "./identity";
import { normalReach } from "../connections/sync";
import { normalViews, settled } from "./normal";
import { DAY_MS } from "../lib/cutList";
import { retractOutcomes } from "../taste/separation";
import { validSource, visiblePost } from "../taste/evidence";

type Post = Doc<"ownPosts">;
type Result = {ok:boolean;body:string};
type Creator = Doc<"creators">;
const revision = (p:Post) => p.promotionChangedAt??p.promotedAt??0;

export function eligibleVideos(posts:Post[],now:number) {
  return posts.filter(p=>p.platform==="tiktok" && p.contentType==="video" && p.promotedAt===undefined &&
    p.createTime<=now && p.metricsAsOf>=p.createTime && Number.isFinite(p.metrics.views) && p.metrics.views>=0)
    .sort((a,b)=>b.createTime-a.createTime);
}

function median(group:Post[]) {
  const views = group.map(p=>p.metrics.views).sort((a,b)=>a-b);
  const mid = Math.floor(views.length/2);
  return Math.round((views[mid]+views[(views.length-1)-mid])/2);
}

/** Predefined comparison rather than searching dozens of splits for an impressive difference.
 * Two equal size groups from the same recent period with comparable observation windows.
 */
export function experiment(posts:Post[], now:number) {
  const usable = eligibleVideos(posts,now).filter(p=>p.createTime>=now-42*DAY_MS &&
    settled(p,now) && p.metricsAsOf>=p.createTime+2*DAY_MS && p.metricsAsOf<=now+60_000 &&
    now-p.metricsAsOf<=7*DAY_MS && p.durationSec && p.durationSec>=3 && p.durationSec<=45);
  const shorts = usable.filter(p=>p.durationSec!<15);
  const others = usable.filter(p=>p.durationSec!>=15);
  const n = Math.min(shorts.length,others.length,6);
  if (n<3) return null;
  const left=shorts.slice(0,n);
  const right=others.slice(0,n);
  // A month of lifetime views on one side versus days on the other is not comparable.
  const meanAge=(xs:Post[])=>xs.reduce((s,p)=>s+p.metricsAsOf-p.createTime,0)/xs.length;
  if (Math.abs(meanAge(left)-meanAge(right))>7*DAY_MS) return null;
  const group=(xs:Post[],label:string)=>({
    label,count:xs.length,median:median(xs),postIds:xs.map(p=>p._id),
    oldestRead:Math.min(...xs.map(p=>p.metricsAsOf)),
  });
  const shorter=group(left,"Under 15 seconds");
  const longer=group(right,"15 to 45 seconds");
  if (!shorter.median || !longer.median) return null;
  const gap = shorter.median / longer.median;
  const result = gap>=1.25 ? "shorter" : gap<=.8 ? "longer" : "similar";
  const change = result==="shorter" ? "Try cutting the setup and show the same kind of reveal in under 15 seconds."
    : result==="longer" ? "Try keeping one extra step before your reveal, bringing the cut to 15–45 seconds."
    : "Pick the length that feels natural. Try showing the result before the setup once.";
  return {shorter,longer,result,change,
    measure:"Keep the subject and format similar. Compare views after two days on each post.",
    caution:"Small sample. Topic and timing may differ. Views alone can’t tell us why people watched.",
  };
}

export function reachConcern(text:string) {
  return /\b(?:shadow[ -]?bann?(?:ed|ing)?|(?:tiktok|the algorithm) (?:hiding|suppressing|burying|punishing|blocking) (?:my|me)|am i (?:being )?suppressed)\b/i.test(text);
}

/** Display only. Keep the underlying counts exact for every comparison. */
export function spokenCount(n:number, qualifier = "about") {
  if (n < 1000) return n.toLocaleString("en-US");
  const rounded = Number(n.toPrecision(2));
  const unit = rounded >= 1e9 ? 1e9 : rounded >= 1e6 ? 1e6 : 1e3;
  const label = String(rounded / unit) + (unit === 1e9 ? "B" : unit === 1e6 ? "M" : "K");
  if (n < unit) return "just under " + label;
  return rounded === n ? label : qualifier + " " + label;
}

export function reachReading(posts:Post[],now:number) {
  const pool=eligibleVideos(posts,now).filter(p=>p.metricsAsOf<=now+60_000 && now-p.metricsAsOf<7*DAY_MS);
  const recent=pool.find(p=>now-p.createTime<=7*DAY_MS);
  if (!recent) return null;
  const history=pool.filter(p=>p.createTime<recent.createTime && settled(p,p.metricsAsOf));
  // A count taken on day one doesn't become a two-day count just because
  // the creator asked again on day three.
  return {
    views: recent.metrics.views,
    ageHoursAtReading: Math.floor((recent.metricsAsOf-recent.createTime)/3_600_000),
    ageHoursNow: Math.floor((now-recent.createTime)/3_600_000),
    previousMedian: settled(recent,recent.metricsAsOf) ? normalViews(history,"tiktok",now) : null,
  };
}

export function concernReply(posts:Post[],now:number) {
  const reading=reachReading(posts,now);
  let comparison="";
  if (reading) {
    const count=spokenCount(reading.views)+(reading.views===1 ? " view" : " views");
    const usual=reading.previousMedian;
    comparison=reading.ageHoursAtReading < 48
      ? "I saw "+count+" on your latest in its first two days. "+
        (reading.ageHoursNow<48 ? "It’s still early." : "I don’t have a newer count.")
      : "Last I checked, your latest had "+count+"."+
        (usual ? " The median for your previous "+usual.n+" settled videos was "+spokenCount(usual.value, "around")+"." : "");
  }
  return [
    ["Views alone can’t tell me if TikTok restricted your account.", comparison].filter(Boolean).join(" "),
    "In the post’s Analytics or More insights, is there a notice saying it’s ineligible for the For You feed? If so, tap it to see why and appeal.",
  ].filter(Boolean).join("\n---\n");
}

export const checkReach = internalQuery({
  args:{creatorId:v.id("creators")},
  handler:async(ctx,{creatorId})=>{
    const c = await ctx.db.get(creatorId);
    if (!c || c.plan.status === "deleting") return concernReply([], Date.now());
    const visible = await visiblePost(ctx, c);
    const rows = await ctx.db.query("ownPosts").withIndex("by_creator", q => q.eq("creatorId",creatorId)).order("desc").take(80);
    return concernReply(rows.map(visible).filter((p): p is Post => !!p), Date.now());
  },
});

export function disclosedBoost(text:string):boolean {
  const words=text.replace(/https?:\/\/\S+/gi,"").trim().replace(/’/g,"'");
  if (/\b(?:if|should|would|might|maybe|didn'?t|don'?t|never|not|think|could|want to|going to|what if|haven'?t|no)\b/i.test(words)) return false;
  return /^(?:(?:actually|hey|btw|just so you know|yeah|yes|fyi)[\s,]+)*(?:(?:i|we)(?:'ve| have)? (?:just |also )?(?:paid to (?:boost|promote)|used (?:tiktok )?promote (?:on|for)|boosted|paid for views (?:on|for)) (?:this|that|it|my |the |our )|(?:this|that|my last (?:post|video))(?: (?:one|video|post))? (?:was|is) (?:boosted|promoted)\b)/i.test(words);
}

export const BOOST_ASK = "I can’t separate paid views from organic ones in the public count. Send the TikTok link for the post you boosted and I’ll leave it out of your usual numbers.";

async function setPromotion(ctx:MutationCtx,c:Creator|null,p:Post|null,on:boolean,expected:number):Promise<Result> {
  const fail = {ok:false,body:"I can’t match this to one of your TikToks yet. Check Your numbers in the app."};
  if (!c || !p || p.creatorId!==c._id || p.platform!=="tiktok" || c.plan.status==="deleting") return fail;
  const visible = await visiblePost(ctx, c);
  if (!visible(p)) return fail;
  const confirmed = on ? "I marked this post as promoted. You’ll still see its counts, but I’ve left it out of your usual numbers."
    : "I removed the promotion mark. This post can count toward your usual numbers again.";
  if ((p.promotedAt!==undefined)===on) return {ok:true,body:confirmed};
  if (revision(p)!==expected) return {ok:false,body:"This post changed somewhere else. Check its current setting first."};
  const stamp=Math.max(Date.now(),expected+1);
  await ctx.db.patch(p._id,{promotedAt:on?stamp:undefined,promotionChangedAt:stamp});
  // Keep downstream readers of stored numbers consistent in the same transaction.
  await ctx.runMutation(internal.onboarding.ingest.computeMultiples,{creatorId:c._id});
  if (on) await retractOutcomes(ctx, c, [p._id], false);
  const owned = await ctx.db.query("ownPosts").withIndex("by_creator",q=>q.eq("creatorId",c._id)).order("desc").take(200);
  const rows = owned.map(visible).filter((p): p is Post => !!p);
  for(const row of rows) {
    if (row.platform!==p.platform || (!row.connected && row.reachMultiple===undefined)) continue;
    const asOf = row.connected?.asOf;
    const n = asOf == null ? null : normalReach(rows.filter(x => x._id !== row._id &&
      x.connected?.accountId === row.connected?.accountId && x.connected?.syncStatus === "synced" &&
      x.connected.asOf !== null && Math.abs(asOf - x.connected.asOf) <= 2 * DAY_MS));
    const reach=row.connected?.reach;
    const value=row.promotedAt===undefined && n && row.connected?.syncStatus === "synced" &&
      reach!=null && Number.isSafeInteger(reach) && reach >= 0 ? Math.round(100*reach/n)/100 : undefined;
    if (row.reachMultiple!==value) await ctx.db.patch(row._id,{reachMultiple:value});
  }
  if (on && !rows.some(r=>r._id===p._id)) await ctx.db.patch(p._id,{reachMultiple:undefined});
  const learned=await ctx.db.query("personalRecords").withIndex("by_creator_kind",q=>q.eq("creatorId",c._id).eq("kind","preference")).order("desc").take(200);
  if (on) for (const r of learned) if (r.active && r.key.startsWith("caption-habit:") && r.sourcePostIds.includes(p._id))
    await ctx.db.patch(r._id,{active:false,invalidatedAt:stamp});
  await refreshMemory(ctx,c,"performance",60_000);
  return {ok:true,body:confirmed};
}

export const promotion = mutation({
  args:{id:v.id("ownPosts"),on:v.boolean(),revision:v.number()},
  handler:async(ctx,a):Promise<Result>=>setPromotion(ctx,await creatorForIdentity(ctx),await ctx.db.get(a.id),a.on,a.revision),
});

/** No model-selected post ID. A creator must send an exact link and disclose the boost. */
export const fromLink = internalMutation({
  args:{creatorId:v.id("creators"),postId:v.string(),url:v.optional(v.string()),messageId:v.id("messages")},
  handler:async(ctx,a):Promise<Result>=>{
    const c=await ctx.db.get(a.creatorId);
    const m=await ctx.db.get(a.messageId);
    const fail={ok:false,body:"I can’t verify which of your posts to mark. You can select it in Your numbers."};
    if (!c || !validSource(c, m)) return fail;
    const links=m.body.match(/https?:\/\/\S+/gi);
    if (links?.length!==1) return fail;
    const submitted=links[0].replace(/[.,!?)]+$/,"");
    const short=/^https:\/\/(?:(?:vm|vt)\.tiktok\.com\/|(?:www\.|m\.)?tiktok\.com\/t\/)[\w-]+\/?(?:[?#].*)?$/i.test(submitted);
    const p=await matchOwnPost(ctx,c,short ? a.url??"" : submitted);
    if (!p || p.platform!=="tiktok" || p.postId!==a.postId ||
        (p.promotionChangedAt??0)>m.ts && p.promotedAt===undefined) return fail;
    const previous=await ctx.db.query("messages").withIndex("by_creator_and_ts",q=>q.eq("creatorId",c._id).lt("ts",m.ts)).order("desc").first();
    if (!disclosedBoost(m.body) && !(previous?.direction==="out" && previous.dedupeKey?.startsWith("boost-ask:") &&
        !!previous.deliveredAt && previous.deliveredAt <= m._creationTime && !previous.withdrawnAt && !previous.failedReceiptAt &&
        !previous.memoryExcludedAt && (previous.contactEpoch??0)===(c.contactEpoch??0) && m.ts-previous.ts<600_000 && /^https?:\/\/\S+$/i.test(m.body.trim()))) return fail;
    return setPromotion(ctx,c,p,true,revision(p));
  },
});
