/**
 * `read(kind, params)`: the only path to ScrapeCreators (plan §3.2, §12.1).
 *
 * Normalize → key → cache hit? → claim (in-flight lock) → vendor call → store +
 * costEvents. Concurrent readers of the same key wait on the claim instead of
 * calling the vendor. Fixture mode (`SCRAPE_FIXTURES=spec|recorded`) answers from
 * bundled fixtures so development and tests spend nothing.
 */

import { internalAction } from "../_generated/server";
import { internal } from "../_generated/api";
import { v } from "convex/values";
import { KINDS, type ReadKind } from "./kinds";
import { fixtureKey, maxAge, partition, ttlFor } from "./policy";
import { regionFor } from "../lib/discovery";
import { safeIssue, usablePage } from "./cache";
import { CREDITS_BY_PATH } from "../integrations/scrapeCreators/platforms/cross";
import { getDefaultClient, ScrapeCreatorsClient, ScrapeCreatorsRateLimitError, type RequestOptions } from "../integrations/scrapeCreators/client";
import { FixtureScrapeCreatorsClient, fixtureStoreFrom } from "../integrations/scrapeCreators/fixtureClient";
import specFixtures from "../integrations/scrapeCreators/fixtures.spec.json";
import recordedFixtures from "../integrations/scrapeCreators/fixtures.recorded.json";
import { fakeRead } from "../eval/dealsWorldData";
import { drillCheck, faultFetch, faultFor, type Fault } from "../eval/faults";
import { replayFor } from "../eval/replay";

/** Pure: ScrapeCreators saying the account is out of credits (HTTP 402). */
export function isOutOfCredits(error: string): boolean {
  return /ScrapeCreators HTTP 402\b|out of credits/i.test(error);
}

const USD_PER_CREDIT = Number(process.env.SCRAPE_CREATORS_USD_PER_CREDIT ?? "0.00188"); // $47 / 25,000
const MAX_WAITS = 17; // bounded jittered polling, no mutation while another reader owns a claim

/**
 * ⚠️ Cached per mode, not globally. `recorded` used to be labelled `recorded` while still
 * being served the spec examples, so a recording run changed nothing and every read looked
 * healthy against the wrong shapes. The recorded set falls back to spec per path, so a path
 * that failed to record still answers.
 */
let fixtureClients: Partial<Record<"spec" | "recorded", FixtureScrapeCreatorsClient>> = {};
export function clientForEnv(): { client: ScrapeCreatorsClient; fixture?: "spec-example" | "recorded" } {
  const mode = process.env.SCRAPE_FIXTURES;
  if (mode === "spec" || mode === "recorded") {
    const map = mode === "recorded"
      ? { ...(specFixtures as Record<string, unknown>), ...(recordedFixtures as Record<string, unknown>) }
      : (specFixtures as Record<string, unknown>);
    fixtureClients[mode] ??= new FixtureScrapeCreatorsClient(
      fixtureStoreFrom(map, mode === "recorded" ? "recorded" : "spec-example"),
    );
    return { client: fixtureClients[mode]!, fixture: mode === "recorded" ? "recorded" : "spec-example" };
  }
  return { client: getDefaultClient() };
}

/**
 * The outage drill (eval/faults.ts): the real client, retries and typed errors included, against a
 * fetch that fails the way ScrapeCreators does. No waiting between retries: the drill measures what
 * happens after the failure, not the backoff.
 */
export function faultClient(fault: Fault): ScrapeCreatorsClient {
  return new ScrapeCreatorsClient({ apiKey: "fault-injected", fetchImpl: faultFetch(fault), sleep: async () => undefined });
}

/** Test hook: drop the cached fixture clients so a test can switch modes. */
export function resetFixtureClients(): void { fixtureClients = {}; }

/** Test hook: how many vendor calls the fixture client has served (in-flight dedupe test). */
export function fixtureCallCount(): number {
  const mode = process.env.SCRAPE_FIXTURES === "recorded" ? "recorded" : "spec";
  return fixtureClients[mode]?.calls.length ?? 0;
}

export class ReadFailed extends Error {
  constructor(public readonly kind: string, public readonly key: string, cause: unknown) {
    super(`read(${kind}) failed: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "ReadFailed";
  }
}


/**
 * ⚠️ Cache what the readers use, not what the vendor sent.
 *
 * The whole vendor payload was being stored, and a live keyword search is ~2.2 MiB against
 * Convex's 1 MiB document limit, so EVERY lane sweep failed with "Value is too large" and
 * the "shape" signal source had never once worked in production. It passed on fixtures only
 * because the recorded fixtures are trimmed to six posts.
 *
 * Downstream code touches exactly three fields of a post's `raw`: `is_ad`, `music.id/id_str`
 * (the sound), and `author.unique_id`. Everything else is bitrate ladders and cover images.
 */
export const CACHE_MAX_BYTES = 850_000; // under Convex's 1 MiB, with room for the wrapper

function slimRaw(raw: unknown): unknown {
  const r = raw as { is_ad?: unknown; music?: { id?: unknown; id_str?: unknown; title?: unknown; author?: unknown }; author?: { unique_id?: unknown } } | null;
  if (!r || typeof r !== "object") return undefined;
  return {
    is_ad: r.is_ad,
    // the sound's name travels with the post, so a post line can say which sound, not just an id
    music: r.music ? { id: r.music.id, id_str: r.music.id_str, title: r.music.title, author: r.music.author } : undefined,
    author: r.author ? { unique_id: r.author.unique_id } : undefined,
  };
}

function slimPost(p: unknown): unknown {
  if (!p || typeof p !== "object") return p;
  const post = p as { raw?: unknown };
  return post.raw === undefined ? p : { ...post, raw: slimRaw(post.raw) };
}

export function slimForCache(value: unknown): unknown {
  let out: unknown = value;
  if (Array.isArray(value)) out = value.map(slimPost);
  else if (value && typeof value === "object") {
    const v = value as { posts?: unknown; raw?: unknown };
    // Charge details were read from the original vendor envelope. Never cache it.
    if (Array.isArray(v.posts)) out = { ...v, posts: v.posts.map(slimPost), raw: undefined };
    else if (v.raw !== undefined) out = { ...v, raw: undefined };
  }
  // Bound encoded bytes, including non-Latin captions and top-level arrays.
  const encoder=new TextEncoder();
  const size=()=>encoder.encode(JSON.stringify(out)??"").byteLength;
  while(size()>CACHE_MAX_BYTES) {
    if(Array.isArray(out) && out.length>1) {
      out=out.slice(0,Math.ceil(out.length/2));
      continue;
    }
    const arrays=Object.entries(out??{}).filter(([,v])=>Array.isArray(v) && v.length>1)
      .sort(([,a],[,b])=>(b as unknown[]).length-(a as unknown[]).length);
    if(!arrays.length) throw Error("vendor item too large");
    const [field,arr]=arrays[0] as [string,unknown[]];
    out={...out as Record<string,unknown>,[field]:arr.slice(0,Math.ceil(arr.length/2))};
  }
  return out;
}

/** Pure: does this read touch Instagram (a platform param of "instagram", or an Instagram url)? */
export function isInstagramRead(_kind: string, params: Record<string, unknown>): boolean {
  if (params.platform === "instagram") return true;
  const url = typeof params.url === "string" ? params.url : "";
  return /instagram\.com/i.test(url);
}

export const read = internalAction({
  args: {
    kind: v.string(),
    params: v.any(),
    creatorId: v.optional(v.id("creators")),
    force: v.optional(v.boolean()),
    refreshOf: v.optional(v.number()),
    cacheOnly: v.optional(v.boolean()),
  },
  handler: async (ctx, { kind, params, creatorId, force, refreshOf, cacheOnly }): Promise<{ value: unknown; cached: boolean; key: string; fetchedAt:number; simulated?:boolean }> => {
    if (!Object.prototype.hasOwnProperty.call(KINDS,kind)) throw new Error(`unknown read kind: ${kind}`);
    const k = kind as ReadKind;
    const specEntry = KINDS[k] as (typeof KINDS)[ReadKind];
    if(creatorId && !params?.region && ["search.keyword","search.top","search.hashtag","suggestions.tiktok"].includes(k)){
      const row=await ctx.runQuery(internal.core.schedule.rowFor,{creatorId});
      if(row) params={...params,region:regionFor(row.timezone,row.discoveryRegion)};
    }
    const normalized = (specEntry.normalize as unknown as (p: Record<string, unknown>) => Record<string, unknown>)(params ?? {});
    // TikTok only (config/platforms): no Instagram read leaves here. Callers are gated first; this is the net.
    if (isInstagramRead(k, normalized)) throw new Error(`TikTok only: ${k}`);
    if ((k==="post.info" || k==="post.comments" || k==="post.transcript") && !normalized.url)
      throw new ReadFailed(k,"","not a TikTok video url");
    const {key:plain,owner}=await partition(k,normalized,creatorId);
    const maxAgeMs=maxAge(k,params??{});
    const now = Date.now();
    // Outage drill: an injected fault skips the cache (the vendor must be reached for it to fail) and
    // takes the real failure path below. Null in production and for every real creator.
    const fault = await faultFor(ctx, creatorId, "scrapecreators", { purpose: `read:${k}`, ref: `drill:${k}|${plain}` });
    // Under a drill fault the cache rows live under their own kind, so the real claim/fail/remember code
    // runs on them without a remembered drill failure (2 min) ever answering a real creator's read of the same key.
    const cacheKind = fault ? `drill:${k}` : k;
    const key = fault ? plain : fixtureKey(plain,process.env.SCRAPE_FIXTURES);
    // Eval fixtures (the partnership gauntlet, the deals world) never reach ScrapeCreators or the shared
    // cache: a local deployment with EVAL_FAKES=1 answers them from the fake world. Real creators never get here.
    if (!fault && creatorId && process.env.EVAL_FAKES === "1" && process.env.ENVIRONMENT_NAME === "local" && await ctx.runQuery(internal.eval.fakes.isFixture, { creatorId })) {
      return { value: fakeRead(k, normalized), cached: true, key, fetchedAt:now, simulated:true };
    }

    // Replay (eval/replay.ts): a zero-credit simulation. The cached row answers whatever its age; a read
    // that was never cached is a named failure, never a vendor call. False in production and for every real creator.
    if (!fault && k !== "vendor.credits" && (await replayFor(ctx, creatorId))) {
      const hit = owner ? null : await ctx.runQuery(internal.eval.replay.cached, { kind:k, key:plain });
      if (hit) return { value:hit.value, cached:true, key:plain, fetchedAt:hit.fetchedAt??now, simulated:true };
      await ctx.runMutation(internal.eval.replay.recordMiss, { creatorId: creatorId!, kind: k, key });
      throw new ReadFailed(k, key, "replay: not in the cache, and a zero-credit run never calls the vendor");
    }

    const lookup={kind:cacheKind,key,owner,maxAgeMs};
    for(let attempt=0;attempt<=MAX_WAITS;attempt++) {
      const request={...lookup,now:Date.now(),force:attempt===0 && Boolean(force || fault),refreshOf};
      const hit=await ctx.runQuery(internal.reads.cache.getFresh,request);
      if(hit.state==="fresh") return {value:hit.value,cached:true,key,fetchedAt:hit.fetchedAt};
      // No claim, polling, network call or reservation when all that is
      // authorized is an already-warm answer. Same partition and max age.
      if (cacheOnly) throw new ReadFailed(k,key,"no fresh cached result within the credit budget");
      if(hit.state==="failed") throw new ReadFailed(k,key,"remembered: "+hit.error);
      if(attempt===MAX_WAITS) break;
      if(hit.state==="inFlight") {
        const wait=Math.min(2000,120*2**attempt)*(.75+Math.random()*.5);
        await new Promise(r=>setTimeout(r,wait));
        continue;
      }
      const claim=await ctx.runMutation(internal.reads.cache.claim,{...request,params:owner?{}:normalized});
      if(!claim.claimed) {
        if(claim.state==="fresh") return {value:claim.value,cached:true,key,fetchedAt:claim.fetchedAt};
        if(claim.state==="failed") throw new ReadFailed(k,key,"remembered: "+claim.error);
        continue;
      }
      let charge:{credits:number;costUsd:number;costSource:"endpoint_table"|"vendor_reported";creatorId?:typeof creatorId}|undefined;
      try {
        // Inside the try: a missing key used to throw before it, leaving the claim in flight so
        // every reader of this key waited out the 24 s wait loop and then failed without a name.
        const { client, fixture } = fault ? { client: faultClient(fault), fixture: undefined } : clientForEnv();
        // The endpoint wrappers flatten envelopes, e.g. aweme_detail. Capture the
        // receipt before that happens and before parsing can throw. Scope it to
        // this claim, never the shared HTTP client. No response data goes in the ledger.
        const metered = {
          async request<T>(endpoint: string, options?: RequestOptions): Promise<T> {
            const raw = await client.request<T>(endpoint, options);
            const reported = fixture ? null : creditsCharged(raw);
            const credits = fixture ? 0 : (reported ?? CREDITS_BY_PATH[endpoint] ?? missingCost(endpoint));
            const total = (charge?.credits ?? 0) + credits;
            charge = {
              credits: total, costUsd: total * USD_PER_CREDIT, creatorId,
              costSource: reported !== null && charge?.costSource !== "endpoint_table" ? "vendor_reported" : "endpoint_table",
            };
            return raw;
          },
        };
        const value = await (specEntry.call as (p: Record<string, unknown>, deps: {client: typeof metered}) => Promise<unknown>)(normalized, { client: metered });
        // A wrapper that returned without any upstream request incurred no charge.
        const { credits, costSource } = charge ?? {credits: 0, costSource: "endpoint_table" as const};
        const payload=slimForCache(value);
        if(!usablePage(k,payload)) throw Error("unreadable vendor page");
        // store counts the charge even for a fenced write.
        charge=undefined;
        const fetchedAt=Date.now();
        const saved=await ctx.runMutation(internal.reads.cache.store, {
          kind: cacheKind,
          key,token:claim.token,
          value:payload,
          now:fetchedAt,
          ttlMs:ttlFor(k,payload,fetchedAt),
          credits,
          costUsd: credits * USD_PER_CREDIT,
          costSource,
          fixture,
          creatorId,
          environment: process.env.ENVIRONMENT_NAME ?? "local",
        });
        if(!saved) continue;
        return { value:payload, cached:false, key, fetchedAt };
      } catch (err) {
        const held=await ctx.runMutation(internal.reads.cache.fail, { kind: cacheKind, key, token:claim.token,error:safeIssue(String(err)),charge,retryAfterSec:err instanceof ScrapeCreatorsRateLimitError?err.retryAfterSec??undefined:undefined,now:Date.now() });
        if(!held) continue;
        /**
         * Out of credits is the operator's to fix and stops everything at once. On 2026-09-24 it broke
         * the scout and watching on dev silently: every caller swallowed its own read failure and the
         * daily balance check hadn't run yet. The first 402 now writes the `credit-balance` failure the
         * hourly alert and the creator status already read (once per 10 minutes, not per call).
         */
        if (isOutOfCredits(String(err))) await ctx.runMutation(internal.core.smoke.recordFailureOnce, { vendor: "scrapecreators", check: drillCheck("credit-balance", fault), detail: { from: `read(${k})`, error: safeIssue(String(err)) }, withinMs: fault ? 0 : 10 * 60_000 }).catch(() => undefined);
        throw new ReadFailed(k, key, safeIssue(String(err)));
      }
    }
    throw new ReadFailed(k, key, "in-flight wait exceeded");
  },
});

/** ScrapeCreators responses carry `credits_charged`; prefer it over the endpoint table when present. */
function creditsCharged(value: unknown): number | null {
  const n = (value as { credits_charged?: unknown } | null)?.credits_charged;
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function missingCost(path: string): never {
  // A wrapper path without a cost row is a bug, not a free call.
  throw new Error(`no credit cost registered for ${path} (CREDITS_BY_PATH)`);
}
