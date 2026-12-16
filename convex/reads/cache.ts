/** Internal cache. A claim can be replaced if its worker dies. Only the
 * current holder can publish or negatively cache a result. */
import { internalQuery } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { internalMutation } from "../lib/functions";
import { v } from "convex/values";

// Longer than the vendor client's three 30 s attempts and bounded backoff.
export const STALE_CLAIM_MS = 120_000;

export function isNotFound(error: string): boolean {
  return /\b404\b|not[_ ]found|account_deactivated|user (?:does not exist|not found)|no such user|couldn't find/i.test(error);
}

export function safeIssue(reason:string):string {
  if (reason.includes("SCRAPE_CREATORS_API_KEY")) return "SCRAPE_CREATORS_API_KEY missing";
  if (isNotFound(reason)) return "HTTP 404 not found";
  const http=reason.match(/\bHTTP\s+([45]\d\d)\b/i);
  if(http) return "ScrapeCreators HTTP "+http[1];
  if(/rate limit/i.test(reason)) return "ScrapeCreators rate limit";
  if(/time.?out|timed out/i.test(reason)) return "ScrapeCreators timed out";
  if(/out of credits/i.test(reason)) return "ScrapeCreators out of credits";
  return "vendor unavailable";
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
  if (!force && !row.error && row.value!==undefined && row.fetchedAt!==undefined && row.fetchedAt<=a.now+5000 &&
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
    return stateFor(row,a);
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
    const id=a.creatorId;
    const c=id ? await ctx.db.query("schedule").withIndex("by_creator",q=>q.eq("creatorId",id)).first() : null;
    const alive=c && c.status!=="deleting";
    // The provider charged even if we lost the lease. Never resurrect an erased identity.
    if(a.credits>0 || a.costUsd>0) await ctx.db.insert("costEvents",{
      creatorId:alive?a.creatorId:undefined,vendor:"scrapecreators",kind:a.kind,units:a.credits,
      costUsd:a.costUsd,costSource:a.costSource,environment:a.environment,at:a.now,
    });
    if(!row || row.token!==a.token || row.inFlightSince===undefined) return false;
    if(row.creatorId && (!alive || row.creatorId!==a.creatorId)) {
      await ctx.db.delete(row._id);
      return false;
    }
    await ctx.db.patch(row._id,{value:a.value,fetchedAt:a.now,expiresAt:a.now+a.ttlMs,token:undefined,
      inFlightSince:undefined,error:undefined,credits:a.credits,fixture:a.fixture});
    return true;
  },
});

export const fail = internalMutation({
  args:{kind:v.string(),key:v.string(),error:v.string(),now:v.number(),token:v.string()},
  handler:async(ctx,a)=>{
    const row=await ctx.db.query("readCache").withIndex("by_key",q=>q.eq("kind",a.kind).eq("key",a.key)).unique();
    if(!row || row.token!==a.token || row.inFlightSince===undefined) return false;
    const error=safeIssue(a.error);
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
