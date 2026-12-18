/** End-to-end calibration. Only the synthetic camera fixture can enter this test, on local dev. */
import { v } from "convex/values";
import { internalAction, internalQuery } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { internalMutation } from "../lib/functions";
import type { Beat, Guide } from "../lib/cutList";
import { durationSeconds } from "../lib/cutList";

function local() {
  if (process.env.ENVIRONMENT_NAME !== "local" || process.env.EVAL_FAKES!=="1" || process.env.MODEL_FAKE==="1")
    throw Error("Use an isolated local deployment, fake transport and live model.");
}

const prefix = "eval-run:draft-studio:";

export const prepare = internalMutation({
  args:{},
  handler:async(ctx):Promise<Id<"creators">>=>{
    local();
    const now = Date.now();
    return await ctx.db.insert("creators",{
      clerkUserId:prefix+now, email:"draft-studio+"+now+"@eval.invalid", handles:{}, ownership:"unverified",
      niche:"stop motion", timezone:"UTC", quietHours:{start:"22:00",end:"07:00"}, tone:"friend", mode:"full",
      dossierVersion:0, notes:[], affinities:[], experiments:[], channel:{paired:false},
      plan:{status:"comped",founding:false,tier:"partner"}, createdAt:now,
      beta:{slot:0,joinedAt:now,adultConfirmedAt:now}, aiSharing:{enabled:true,version:1,revision:1,updatedAt:now}, attentionPace:"asked",
    });
  },
});

type Playback = {
  bodies:string[]; beats:Beat[]; guide:Guide|null;
  costs:Array<{kind:string;costUsd:number;latencyMs?:number;source:string;vendor:string;ok?:boolean}>;
};

export const inspect = internalQuery({
  args:{creatorId:v.id("creators"),messageId:v.id("messages")},
  handler: async(ctx,{creatorId,messageId}):Promise<Playback>=>{
    local();
    const creator = await ctx.db.get(creatorId);
    const input = await ctx.db.get(messageId);
    if (!creator?.clerkUserId.startsWith(prefix) || creator.channel.paired || creator.phone || input?.creatorId!==creatorId)
      throw Error("This review only works on the studio’s unpaired test user.");
    const messages=await ctx.db.query("messages").withIndex("by_creator_and_ts",q=>q.eq("creatorId",creatorId)).collect();
    const f = await ctx.db.query("finishes").withIndex("by_message",q=>q.eq("messageId",messageId)).unique();
    const costs=await ctx.db.query("costEvents").withIndex("by_creator_at",q=>q.eq("creatorId",creatorId)).collect();
    return {
      bodies:messages.filter(m=>m.direction==="out").map(m=>m.body),beats:input.draftWatch?.beats??[],
      guide:f?.creatorId===creatorId ? f.guide??null : null,
      costs:costs.map(r=>({kind:r.kind,costUsd:r.costUsd,latencyMs:r.latencyMs,source:r.costSource,vendor:r.vendor,ok:r.succeeded})),
    };
  },
});

export const run = internalAction({
  args:{mp4:v.string()},
  handler:async(ctx,a):Promise<Playback & {elapsedMs:number; route?:string}>=>{
    local();
    if (a.mp4.length>80_000) throw Error("Use the small calibration fixture.");
    const movie = Uint8Array.from(atob(a.mp4),c=>c.charCodeAt(0));
    if (durationSeconds(movie.buffer)!==8) throw Error("Expected the eight second calibration file.");
    const creatorId = await ctx.runMutation(internal.eval.draftStudio.prepare,{});
    const start = Date.now();
    const fileId = await ctx.storage.store(new Blob([movie],{type:"video/mp4"}));
    const messageId = await ctx.runMutation(internal.eval.expertBench.recordDraft,{
      creatorId,fileId,mime:"video/mp4",body:"help me edit this. what order would you cut it in?",
    });
    const response = await ctx.runAction(internal.agent.converse.run,{creatorId,messageId});
    const result = await ctx.runQuery(internal.eval.draftStudio.inspect,{creatorId,messageId});
    return {...result,elapsedMs:Date.now()-start,route:response.reason};
  },
});
