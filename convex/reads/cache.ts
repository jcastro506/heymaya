/** Internal cache. A claim can be replaced if its worker dies. Only the
 * current holder can publish or negatively cache a result. */
import { recordExpense } from "../core/costs";
import { KINDS } from "./kinds";
import { internalQuery, type QueryCtx, type MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { internalMutation } from "../lib/functions";
import { v } from "convex/values";

// Longer than the vendor client's three 30 s attempts and bounded backoff.
export const STALE_CLAIM_MS = 120_000;

export function isNotFound(error: string): boolean {
  // A handle, caption or provider URL containing "404" is not a status.
  const status=error.match(/\bHTTP\s+([45]\d\d)\b/i);
  if(status) return status[1]==="404";
  return /"(?:error|code)"\s*:\s*"(?:account_deactivated|not_found)"|^(?:user does not exist|user not found|no such user|account_deactivated|not_found)$/i.test(error.trim());
}

export function safeIssue(reason:string):string {
  if (reason.includes("SCRAPE_CREATORS_API_KEY")) return "SCRAPE_CREATORS_API_KEY missing";
  if (isNotFound(reason)) return "HTTP 404 not found";
  const http=reason.match(/\bHTTP\s+([45]\d\d)\b/i);
  if(http) return "ScrapeCreators HTTP "+http[1];
  if(/rate limit/i.test(reason)) return "ScrapeCreators rate limit";
  if(/timed?[- ]?out|after \d+ms/i.test(reason)) return "ScrapeCreators timed out";
  if(/out of credits/i.test(reason)) return "ScrapeCreators out of credits";
  if(reason.includes("unreadable vendor page")) return "unreadable vendor page";
  if(reason.includes("vendor item too large")) return "vendor item too large";
  return "vendor unavailable";
}

const PAUSE_KEY="scrapecreators:retry";
const provider=(a:{kind:string;key:string})=>a.kind!=="vendor.credits" && !a.key.startsWith("fixture:") &&
  Object.prototype.hasOwnProperty.call(KINDS,a.kind);
const pauseRow=(ctx:Pick<QueryCtx,"db">)=>ctx.db.query("syncState").withIndex("by_key",q=>q.eq("key",PAUSE_KEY)).first();

async function held(ctx:Pick<QueryCtx,"db">,a:Request) {
  if(!provider(a)) return null;
  const row=await pauseRow(ctx);
  if(!row) return null;
  const [until,reason]=row.value.split("|");
  return Number(until)>a.now?{state:"failed" as const,error:safeIssue(reason)}:null;
}

async function backoff(ctx:MutationCtx,a:{kind:string;key:string;now:number;retryAfterSec?:number},reason:string){
  if(!provider(a)) return;
  const wait=/HTTP 402|out of credits/.test(reason)?600:/HTTP 429|rate limit/.test(reason)?
    Math.min(3600,Math.max(60,a.retryAfterSec??0)):0;
  if(!wait) return;
  const until=a.now+1000*wait;
  const prev=await pauseRow(ctx);
  if(prev && Number(prev.value.split("|")[0])>=until) return;
  const data={key:PAUSE_KEY,updatedAt:a.now,value:until+"|"+reason};
  if(prev) await ctx.db.replace(prev._id,data);
  else await ctx.db.insert("syncState",data);
}

/** Reject structurally empty posts from a changed provider envelope.
 * A genuinely empty page remains a valid, short-lived answer. */
export function usablePage(kind:string,value:unknown):boolean {
  if(!["account.posts","search.keyword","search.hashtag","search.top","trending.tiktok","sound.tiktokVideos"].includes(kind)) return true;
  const posts=Array.isArray(value)?value:(value as {posts?:unknown}|null)?.posts;
  return Array.isArray(posts) && (!posts.length || posts.some(p=>typeof p?.postId==="string" && !!p.postId.trim()));
}

type Request = {kind:string;key:string;now:number;owner?:Id<"creators">;maxAgeMs?:number;force?:boolean;refreshOf?:number};
const args = {kind:v.string(),key:v.string(),now:v.number(),owner:v.optional(v.id("creators")),
  maxAgeMs:v.optional(v.number()),force:v.optional(v.boolean()),refreshOf:v.optional(v.number())};

/** The same decision runs on the cheap read path, in the claim transaction
 * and for every waiter. Changing a freshness goal never changes identity. */
export function stateFor(row:Doc<"readCache">|null,a:Request) {
  if (!row) return {state:"missing" as const};
  if (row.creatorId!==a.owner) throw Error("cache partition mismatch");
  if (row.inFlightSince!==undefined) return a.now-row.inFlightSince<STALE_CLAIM_MS
    ? {state:"inFlight" as const} : {state:"stale" as const};
  if (row.fixture && !row.key.startsWith("fixture:")) return {state:"stale" as const};
  if (row.error && row.expiresAt>a.now) return {state:"failed" as const,error:safeIssue(row.error)};
  // Another worker may have already replaced the signed URL that failed.
  const force=a.force && (a.refreshOf===undefined || row.fetchedAt===undefined || row.fetchedAt<=a.refreshOf);
  if (!force && !row.error && row.value!==undefined && usablePage(row.kind,row.value) && row.fetchedAt!==undefined && row.fetchedAt<=a.now+5000 &&
    row.expiresAt>a.now && (a.maxAgeMs===undefined || a.now-row.fetchedAt<a.maxAgeMs))
    return {state:"fresh" as const,value:row.value,fetchedAt:row.fetchedAt,fixture:row.fixture};
  return {state:"stale" as const};
}

export const getFresh = internalQuery({
  args,
  handler:async(ctx,a)=>{
    if (a.owner) {
      const c=await ctx.db.get(a.owner);
      if(!c || c.plan.status==="deleting") throw Error("private cache unavailable");
    }
    const row=await ctx.db.query("readCache").withIndex("by_key",q=>q.eq("kind",a.kind).eq("key",a.key)).unique();
    const state=stateFor(row,a);
    // A quota outage cannot invalidate good data. Check the pause only
    // where the next step would create a new paid request.
    if(state.state==="missing" || state.state==="stale") return (await held(ctx,a))??state;
    return state;
  },
});

export const claim = internalMutation({
  args:{...args,params:v.any()},
  handler:async(ctx,a)=>{
    if(a.owner) {
      const c=await ctx.db.get(a.owner);
      if(!c || c.plan.status==="deleting") throw Error("private cache unavailable");
    }
    const row=await ctx.db.query("readCache").withIndex("by_key",q=>q.eq("kind",a.kind).eq("key",a.key)).unique();
    const prior=stateFor(row,a);
    if(prior.state==="fresh" || prior.state==="inFlight" || prior.state==="failed")
      return {claimed:false as const,...prior};
    const paused=await held(ctx,a);
    if(paused) return {claimed:false as const,...paused};
    const token=String(a.now)+"-"+Math.random().toString(36).slice(2);
    const pending={token,inFlightSince:a.now,expiresAt:a.now+STALE_CLAIM_MS,
      params:a.owner?{}:a.params,error:undefined,value:undefined,fetchedAt:undefined,fixture:undefined};
    if(row) await ctx.db.patch(row._id,pending);
    else await ctx.db.insert("readCache",{kind:a.kind,key:a.key,creatorId:a.owner,...pending});
    return {claimed:true as const,token};
  },
});

export const store = internalMutation({
  args:{
    kind:v.string(), key:v.string(), token:v.string(), value:v.any(), now:v.number(), ttlMs:v.number(),
    credits:v.number(),costUsd:v.number(),costSource:v.union(v.literal("vendor_reported"),v.literal("endpoint_table")),
    fixture:v.optional(v.union(v.literal("recorded"),v.literal("spec-example"))),
    creatorId:v.optional(v.id("creators")),environment:v.string(),
  },
  handler:async(ctx,a):Promise<boolean>=>{
    const row=await ctx.db.query("readCache").withIndex("by_key",q=>q.eq("kind",a.kind).eq("key",a.key)).unique();
    // A lost claim can still have incurred a charge. The ledger and personal
    // budget share one transaction, even if the result is no longer useful.
    if (a.credits>0 || a.costUsd>0 || a.costSource==="vendor_reported") await recordExpense(ctx, {
      creatorId:a.creatorId, vendor:"scrapecreators", kind:a.kind, purpose:a.kind, resource:a.kind,
      unit:"credits", units:a.credits, costUsd:a.costUsd, costSource:a.costSource, environment:a.environment, at:a.now, succeeded:true,
    });
    if(!row || row.token!==a.token || row.inFlightSince===undefined) return false;
    if(row.creatorId) {
      const owner = await ctx.db.get(row.creatorId);
      if(!owner || owner.plan.status === "deleting" || row.creatorId!==a.creatorId) {
        await ctx.db.delete(row._id);
        return false;
      }
    }
    await ctx.db.patch(row._id,{value:a.value,fetchedAt:a.now,expiresAt:a.now+a.ttlMs,token:undefined,
      inFlightSince:undefined,error:undefined,credits:a.credits,fixture:a.fixture});
    return true;
  },
});

export const fail = internalMutation({
  args:{kind:v.string(),key:v.string(),error:v.string(),now:v.number(),token:v.string(),retryAfterSec:v.optional(v.number()),
    charge:v.optional(v.object({credits:v.number(),costUsd:v.number(),costSource:v.union(v.literal("endpoint_table"),v.literal("vendor_reported")),creatorId:v.optional(v.id("creators"))}))},
  handler:async(ctx,a)=>{
    const row=await ctx.db.query("readCache").withIndex("by_key",q=>q.eq("kind",a.kind).eq("key",a.key)).unique();
    const error=safeIssue(a.error);
    if(a.charge && (a.charge.credits>0 || a.charge.costSource==="vendor_reported")){
      const {credits,costUsd,costSource,creatorId}=a.charge;
      await recordExpense(ctx, {
        creatorId, vendor:"scrapecreators", kind:a.kind, purpose:a.kind, resource:a.kind,
        unit:"credits", units:credits, costUsd, costSource, at:a.now, succeeded:false, failureKind:"payload",
      });
    }
    if(!row || row.token!==a.token || row.inFlightSince===undefined) return false;
    await backoff(ctx,a,error);
    await ctx.db.patch(row._id,{value:undefined,fetchedAt:undefined,inFlightSince:undefined,token:undefined,
      error,expiresAt:a.now+(isNotFound(error)?86_400_000:120_000)});
    return true;
  },
});

/** Limit physical cleanup by bytes as well as row count. Old unscoped private
 * entries are never read, and are removed ahead of their previous expiry. */
export const trim = internalMutation({
  args:{remaining:v.optional(v.number())},
  handler:async(ctx,a):Promise<number>=>{
    const max=10;
    const now=Date.now();
    const expired=await ctx.db.query("readCache").withIndex("by_expiresAt",q=>q.lte("expiresAt",now)).take(max);
    for(const row of expired) await ctx.db.delete(row._id);
    let removed=expired.length;
    for(const kind of ["account.following","account.collection"]) {
      if(removed>=max) break;
      const legacy=await ctx.db.query("readCache").withIndex("by_creator",q=>q.eq("creatorId",undefined).eq("kind",kind)).take(max-removed);
      for(const row of legacy) await ctx.db.delete(row._id);
      removed+=legacy.length;
    }
    const remaining=Math.min(a.remaining??99,99);
    if(removed===max && remaining>0) await ctx.scheduler.runAfter(250,internal.reads.cache.trim,{remaining:remaining-1});
    return removed;
  },
});
