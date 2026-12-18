/** Preserve the sender's order even when a later attachment finishes downloading first.
 * The webhook reserves all positions in one transaction. Downloads only fill positions.
 * A single job waits (bounded) for the batch, or yields to the next question in the burst.
 */
import { v } from "convex/values";
import { internalAction, internalQuery, type ActionCtx } from "../_generated/server";
import { internalMutation } from "../lib/functions";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { normalizePhone } from "../integrations/claw/client";
import { isOptOutKeyword } from "../integrations/linq/client";
import { MAX_CLIPS, DAY_MS, DRAFT_DAYS } from "../lib/cutList";
import { ATTACHMENT_MAX_BYTES } from "./imessage";

type Media = {url:string; mimeType:string; sizeBytes?:number|null};
const WAIT_MS = 130_000;
const MAX_ALBUM = 24; // keep room for the question in burstFor's thirty most recent rows

/** Called only after vendor signature, direction and group verification. */
export async function acceptMedia(ctx:ActionCtx,a:{
  from:string; messageId:string; media:Media[]; text:string; sentAt:number; chatId?:string; health?:string;
}):Promise<boolean> {
  if (!a.media.length) return false;
  // A stop keyword is never a prompt. Don't fetch any media that came with it.
  if (isOptOutKeyword(a.text)) {
    await ctx.scheduler.runAfter(0,internal.core.imessage.handleText,{
      from:a.from,text:a.text,channelMessageId:a.messageId,ts:a.sentAt,chatId:a.chatId,health:a.health,
    });
    return true;
  }
  const videos = a.media.flatMap((m,index)=>{
    const mimeType = m.mimeType.toLowerCase().split(";")[0].trim();
    return mimeType.startsWith("video/") ? [{index,url:m.url,mimeType,oversize:(m.sizeBytes??0)>ATTACHMENT_MAX_BYTES}] : [];
  });
  if (!videos.length) return false;
  await ctx.runMutation(internal.core.videoBatch.receive,{
    from:a.from,channelMessageId:a.messageId,caption:a.text,ts:a.sentAt,chatId:a.chatId,health:a.health,
    videos:videos.slice(0,MAX_ALBUM+1),mixed:videos.length!==a.media.length,
  });
  return true;
}

export const receive = internalMutation({
  args:{
    from:v.string(),channelMessageId:v.string(),caption:v.string(),ts:v.number(),
    chatId:v.optional(v.string()),health:v.optional(v.string()),mixed:v.boolean(),
    videos:v.array(v.object({index:v.number(),url:v.string(),mimeType:v.string(),oversize:v.boolean()})),
  },
  handler:async(ctx,a):Promise<{recorded:boolean;reason?:string;ids?:Id<"messages">[]}>=>{
    const phone = normalizePhone(a.from);
    if (!phone || !a.videos.length || isOptOutKeyword(a.caption)) return {recorded:false,reason:"not a draft"};
    const c = await ctx.db.query("creators").withIndex("by_phone",q=>q.eq("phone",phone)).first();
    if (!c || c.channel.kind!=="imessage" || !c.channel.paired || c.channel.optedOutAt!==undefined || c.plan.status==="deleting")
      return {recorded:false,reason:"not paired"};
    const key = (index:number) => a.channelMessageId+":att"+index;
    if (await ctx.db.query("messages").withIndex("by_channel_message",q=>q.eq("channelMessageId",key(a.videos[0].index))).first())
      return {recorded:false,reason:"duplicate"};
    await ctx.runMutation(internal.core.imessage.recordChat,{phone,chatId:a.chatId,health:a.health,theyWrote:true});
    const now=Date.now();
    const ids:Id<"messages">[]=[];
    // A very large album cannot retain its original numbering inside the turn history.
    // Ask for smaller groups once, without downloading anything or suggesting a wrong cut.
    const reject = a.mixed ? "mixed" : a.videos.length>MAX_ALBUM ? "album" : undefined;
    const items = reject ? a.videos.slice(0,1) : a.videos;
    for(const [i,m] of items.entries()) {
      const issue = reject ?? (i < items.length-MAX_CLIPS ? "omitted" : m.oversize ? "size" : undefined);
      const id = await ctx.db.insert("messages",{
        creatorId:c._id,contactEpoch:c.contactEpoch,direction:"in",surface:"imessage",kind:"file",
        channelMessageId:key(m.index),body:i===0?a.caption:"",ts:a.ts+i/1000,
        fileMime:m.mimeType, draftIssue:issue,draftIncomingUntil:issue?undefined:now+WAIT_MS,
        draftExpiresAt:now+DRAFT_DAYS*DAY_MS,
      });
      ids.push(id);
      if (!issue) await ctx.scheduler.runAfter(0,internal.core.videoBatch.fetchOne,{messageId:id,url:m.url,mime:m.mimeType});
    }
    const open=await ctx.db.query("messages").withIndex("by_creator_and_awaiting",q=>q.eq("creatorId",c._id).eq("awaitingAnswer",true)).collect();
    for(const m of open) await ctx.db.patch(m._id,{awaitingAnswer:false});
    const messageId=ids[ids.length-1];
    await ctx.runMutation(internal.core.jobs.enqueue,{
      creatorId:c._id,kind:"converse",idempotencyKey:"converse:"+messageId,
      payloadJson:JSON.stringify({messageId,kind:"file",mime:items[items.length-1].mimeType}),
    });
    return {recorded:true,ids};
  },
});

export const canFetch = internalQuery({
  args:{messageId:v.id("messages")},
  handler:async(ctx,a)=>{
    const m=await ctx.db.get(a.messageId);
    if (!m?.draftIncomingUntil || m.draftIncomingUntil<=Date.now() || m.withdrawnAt || m.memoryExcludedAt || m.fileId) return false;
    const owner=await ctx.db.get(m.creatorId);
    return !!owner && owner.plan.status!=="deleting" && owner.channel.paired && owner.channel.kind==="imessage" &&
      owner.channel.optedOutAt===undefined && (owner.contactEpoch??0)===(m.contactEpoch??0);
  },
});

export const fetchOne = internalAction({
  args:{messageId:v.id("messages"),url:v.string(),mime:v.string()},
  handler:async(ctx,a):Promise<void>=>{
    if (!await ctx.runQuery(internal.core.videoBatch.canFetch,{messageId:a.messageId})) return;
    // On a crashed worker the reserved slot itself also has a deadline.
    const r=await ctx.runAction(internal.core.bigMedia.fetchToStorage,{url:a.url,mimeType:a.mime})
      .catch(()=>({ok:false as const,reason:"download"}));
    await ctx.runMutation(internal.core.videoBatch.complete,{
      messageId:a.messageId,fileId:r.ok?r.storageId as Id<"_storage">:undefined,
      tooBig:!r.ok && r.reason==="too big",
    });
  },
});

export const complete = internalMutation({
  args:{messageId:v.id("messages"),fileId:v.optional(v.id("_storage")),tooBig:v.boolean()},
  handler:async(ctx,a):Promise<boolean>=>{
    const m = await ctx.db.get(a.messageId);
    if (m?.fileId && m.fileId===a.fileId) return true;
    const c = m ? await ctx.db.get(m.creatorId) : null;
    if (!m?.draftIncomingUntil || m.draftIncomingUntil<=Date.now() || m.withdrawnAt || m.memoryExcludedAt || !c ||
        c.plan.status==="deleting" || c.channel.optedOutAt!==undefined || !c.channel.paired || c.channel.kind!=="imessage" ||
        (m.contactEpoch??0)!==(c.contactEpoch??0)) {
      if (a.fileId && await ctx.db.system.get(a.fileId)) await ctx.storage.delete(a.fileId);
      return false;
    }
    await ctx.db.patch(m._id,{fileId:a.fileId,fileUniqueId:a.fileId?m.channelMessageId:undefined,
      draftIssue:a.fileId?undefined:a.tooBig?"size":"download",draftIncomingUntil:undefined});
    return true;
  },
});
