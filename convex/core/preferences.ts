/** Creator-stated defaults are authoritative on both surfaces. They are
 * independent of style estimates, the calendar, outreach and plan state. */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { query, type MutationCtx } from "../_generated/server";
import { internalMutation, mutation } from "../lib/functions";
import { camera, minutes, type Camera } from "../onboarding/starter";
import { recordAction } from "./act";
import { creatorForIdentity } from "./identity";
import { forgetEvidence, recordVisible, revokeMemoryRule } from "../agent/personalHistory";

type Creator=Doc<"creators">;
type Limits={camera?:Camera;minutes?:10|30|60};
type Change=Limits & {reset?:boolean};
type Result={ok:boolean;body:string};
type Entry={id:string;kind:"rule"|"note"|"record";source:"stated"|"inferred"|"summary";text:string;at:number};
const version=(c:Creator)=>c.creativeChangedAt??c.creativePrefs?.updatedAt??0;
const unavailable={ok:false,body:"I couldn’t find that on your account. Refresh and try again."};
const stale={ok:false,body:"Your filming settings changed. Check the new values and try again."};

export const creative=query({
  args:{},
  handler:async(ctx):Promise<(Limits & {revision:number; entries:Entry[]})|null>=>{
    const c=await creatorForIdentity(ctx);
    if (!c || c.plan.status==="deleting") return null;
    const entries:Entry[]=[];
    const rules=await ctx.db.query("directives").withIndex("by_creator_and_active",q=>q.eq("creatorId",c._id).eq("active",true)).collect();
    for(const r of rules) entries.push({id:r._id,kind:"rule",source:"stated",text:r.verbatim,at:r.createdAt});
    for(const n of c.notes) if(!n.tombstonedAt && (!n.expiresHint || n.expiresHint>Date.now()))
      entries.push({id:n.id,kind:"note",source:"summary",text:n.text,at:n.at});
    const records=await ctx.db.query("personalRecords").withIndex("by_creator",q=>q.eq("creatorId",c._id)).order("desc").take(80);
    for(const r of records) {
      if(r.kind==="style" || !await recordVisible(ctx,r,c._id)) continue;
      entries.push({id:r._id,kind:"record",source:r.sourcePostIds.length?"inferred":"stated",text:r.text,at:r.at});
    }
    return {revision:version(c),minutes:c.creativePrefs?.minutes,camera:c.creativePrefs?.camera,
      entries:entries.sort((a,b)=>b.at-a.at)};
  },
});

async function save(ctx:MutationCtx,c:Creator,limits:Limits,expected:number,fromApp:boolean):Promise<Result> {
  if (expected!==version(c)) return stale;
  const now=Math.max(Date.now(),expected+1);
  const reset=!limits.minutes && !limits.camera;
  await ctx.db.patch(c._id,{creativeChangedAt:now,updatedAt:now,creativePrefs:reset?undefined:{...limits,updatedAt:now}});
  if(fromApp) await recordAction(ctx,{creatorId:c._id,kind:"settings.update",summary:reset?"cleared filming defaults":"changed filming defaults"});
  if(reset) return {ok:true,body:"I cleared your filming defaults. Your existing projects are unchanged."};
  const style=limits.camera && {hands:"hands and objects only, no talking",voice:"voiceover with your face out of frame",face:"talking to camera is fine"}[limits.camera];
  const time=limits.minutes && "up to "+limits.minutes+" minutes to film";
  return {ok:true,body:"I’ll use this for new ideas. "+[style,time].filter(Boolean).join(" and ").replace(/^./,c=>c.toUpperCase())+"."};
}

export const setFilming=mutation({
  args:{camera:v.optional(camera),minutes:v.optional(minutes),revision:v.number()},
  handler:async(ctx,a):Promise<Result>=>{
    const c=await creatorForIdentity(ctx);
    if (!c || c.plan.status==="deleting") return unavailable;
    return save(ctx,c,{camera:a.camera,minutes:a.minutes},a.revision,true);
  },
});

/** Only a standalone, unambiguous instruction changes a lasting setting.
 * Never accept a model's guess at a camera, budget or user identity. */
export function filmingRequest(text:string):Change|null {
  let words=text.toLowerCase().trim().replace(/[’]/g,"'").replace(/[.!]+$/,"").replace(/\s+/g," ");
  if (/^(?:reset|clear) my filming (?:preferences|defaults|settings)$/.test(words)) return {reset:true};
  const lasting=/^(?:from now on|always|for future (?:ideas|videos|shoots))[, ]+/.test(words) || /[,]? (?:from now on|for future (?:ideas|videos|shoots))$/.test(words);
  words=words.replace(/^(?:from now on|always|for future (?:ideas|videos|shoots))[, ]+/,"")
    .replace(/[,]? (?:from now on|for future (?:ideas|videos|shoots))$/,"").replace(/^please /,"");
  if (/^(?:i only film (?:my )?hands|i only do hands[ -]only (?:shoots|videos)|never show my face or (?:use )?my voice)$/.test(words) ||
    (lasting && /^(?:(?:keep it|do|use) )?hands[ -]only$/.test(words))) return {camera:"hands"};
  if (/^i only (?:do|make) voice[ -]?overs?(?: videos)?$/.test(words) ||
    (lasting && /^(?:(?:keep it|do|use) )?voice[ -]?over(?: only)?$/.test(words))) return {camera:"voice"};
  if(lasting && /^(?:i'm (?:fine|ok|okay|comfortable) (?:with )?talking to (?:the )?camera|talking to camera is fine)$/.test(words)) return {camera:"face"};
  const time=words.match(/^(?:limit (?:my )?shoots to|keep (?:my )?shoots to|i (?:only|usually) have) (10|30|60) min(?:ute)?s?(?: to film)?$/);
  if(time && (lasting || words.startsWith("limit ") || words.startsWith("i usually have") && words.endsWith("to film")))
    return {minutes:Number(time[1]) as 10|30|60};
  return null;
}

export const fromMessage=internalMutation({
  args:{creatorId:v.id("creators"),messageId:v.id("messages")},
  handler:async(ctx,a):Promise<Result>=>{
    const c=await ctx.db.get(a.creatorId),m=await ctx.db.get(a.messageId);
    if(!c || c.plan.status==="deleting" || !m || m.creatorId!==c._id || m.kind!=="inbound" ||
      m.direction!=="in" || m.memoryExcludedAt || m.withdrawnAt ||
      (m.surface==="imessage" && (m.contactEpoch??0)!==(c.contactEpoch??0))) return unavailable;
    const requested=filmingRequest(m.body);
    if (!requested || m.memoryProcessedAt || m.ts<=version(c)) return stale;
    const next=requested.reset?{}:{camera:requested.camera??c.creativePrefs?.camera,minutes:requested.minutes??c.creativePrefs?.minutes};
    const result=await save(ctx,c,next,version(c),false);
    if(result.ok) await ctx.db.patch(m._id,{memoryProcessedAt:Date.now(),filmingSetting:true});
    return result;
  },
});

export const removeMemory=mutation({
  args:{kind:v.union(v.literal("rule"),v.literal("note"),v.literal("record")),id:v.string(),at:v.number()},
  handler:async(ctx,a):Promise<Result>=>{
    const c=await creatorForIdentity(ctx);
    if(!c || c.plan.status==="deleting") return unavailable;
    if(a.kind==="rule") {
      const id=ctx.db.normalizeId("directives",a.id);
      const r=id && await ctx.db.get(id);
      if(!r || r.createdAt!==a.at || !await revokeMemoryRule(ctx,c,r)) return unavailable;
    } else if(a.kind==="note") {
      const n=c.notes.find(n=>n.id===a.id && n.at===a.at && !n.tombstonedAt);
      if(!n) return unavailable;
      await forgetEvidence(ctx,c,n);
    } else {
      const id=ctx.db.normalizeId("personalRecords",a.id);
      const r=id && await ctx.db.get(id);
      if(!r || r.at!==a.at || r.kind==="style" || !await recordVisible(ctx,r,c._id)) return unavailable;
      await forgetEvidence(ctx,c,{id:a.id,text:r.text,kind:"fact",at:r.at,sourceMessageId:r.sourceMessageIds[0]},
        {sourceMessageIds:new Set(r.sourceMessageIds),needles:[],allPartnerships:false});
    }
    await recordAction(ctx,{creatorId:c._id,kind:"rule.revoke",summary:"removed a saved memory"});
    return {ok:true,body:"Removed from memory."};
  },
});
