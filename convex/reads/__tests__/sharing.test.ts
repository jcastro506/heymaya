import { convexTest } from "convex-test";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import schema from "../../schema";
import { internal } from "../../_generated/api";
import { fixtureCallCount,resetFixtureClients,slimForCache,CACHE_MAX_BYTES } from "../read";
import { MINUTE,HOUR,DAY,maxAge,partition,ttlFor } from "../policy";
import { permalink } from "../key";
import { STALE_CLAIM_MS } from "../cache";

const now=Date.UTC(2026,11,16,19);
const cache=internal.reads.cache;
const read=internal.reads.read.read;
const acct={platform:"tiktok",handle:"@Runner",sort:"latest",slot:"sample-15"};
const make=()=>convexTest(schema,modules);
const people=async(t:ReturnType<typeof make>)=>t.run(async ctx=>[await seedCreator(ctx,"a"),await seedCreator(ctx,"b")]);
beforeEach(()=>{vi.stubEnv("SCRAPE_FIXTURES","spec");vi.stubEnv("ENVIRONMENT_NAME","test");resetFixtureClients()});
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();resetFixtureClients()});

describe("one source, two surfaces",()=>{
  it("a spent tool budget can use fresh evidence without triggering or refreshing a read",async()=>{
    vi.useFakeTimers({now});
    const t=make(), [creatorId]=await people(t);
    const params={...acct,slot:"investigate"};
    const warm=()=>t.action(read,{creatorId,kind:"account.posts",params,cacheOnly:true});
    await expect(warm()).rejects.toThrow(/credit budget/);
    expect(fixtureCallCount()).toBe(0);
    const live=await t.action(read,{creatorId,kind:"account.posts",params});
    expect(await warm()).toMatchObject({cached:true,value:live.value});
    vi.setSystemTime(now+16*MINUTE);
    await expect(warm()).rejects.toThrow(/credit budget/);
    expect(fixtureCallCount()).toBe(1);
    expect((await t.run(ctx=>ctx.db.query("readCache").collect()))[0].inFlightSince).toBeUndefined();
  });
  it("joins simultaneous owner, watcher, profile, setup and chat reads but keeps cursors distinct",async()=>{
    const t=make(), ids=await people(t);
    const calls=["sample-1","sample-2","profile","onboarding","readback-1","investigate",undefined,"onboarding"];
    const results=await Promise.all(calls.map((slot,i)=>t.action(read,{kind:"account.posts",creatorId:ids[i%2],
      params:{...acct,slot,handle:i%2?" @Runner ":"runner",sort:i===3?"popular":"latest"}})));
    expect(fixtureCallCount()).toBe(1);
    expect(new Set(results.map(x=>x.key)).size).toBe(1);
    expect(new Set(results.map(x=>x.fetchedAt)).size).toBe(1);
    expect(results.filter(x=>!x.cached)).toHaveLength(1);
    for(const r of results) expect(r.value).toEqual(results[0].value);
    const older=await t.action(read,{kind:"account.posts",params:{...acct,cursor:"1111"}});
    expect(older.key).not.toBe(results[0].key);
    expect(fixtureCallCount()).toBe(2);
  });

  it("an active user refreshes an aged watchlist result and the entire next pass can reuse that read",async()=>{
    vi.useFakeTimers({now});
    const t=make(), fetch=(slot:string)=>t.action(read,{kind:"account.posts",params:{...acct,slot}});
    const initial=await fetch("sample-45");
    vi.setSystemTime(now+16*MINUTE);
    expect(await fetch("sample-46")).toMatchObject({cached:true,fetchedAt:initial.fetchedAt});
    expect((await fetch("profile")).cached).toBe(false);
    vi.setSystemTime(now+6*HOUR);
    expect((await fetch("sample-47")).cached).toBe(true);
    vi.setSystemTime(now+7*HOUR);
    expect((await fetch("sample-48")).cached).toBe(false);
    expect(fixtureCallCount()).toBe(3);
    expect(await t.run(ctx=>ctx.db.query("readCache").collect())).toHaveLength(1);
  });

  it("isolates regions, sort and search window while normalizing spelling, whitespace and share URLs", async()=>{
    const t=make();
    const search=(other={})=>t.action(read,{kind:"search.keyword",params:{keyword:"  Half   MARATHON ",sort:"most-liked",window:"this-week",region:"us",...other}});
    await search();
    expect((await search({keyword:"half marathon",region:"US"})).cached).toBe(true);
    expect((await search({region:"CA"})).cached).toBe(false);
    expect((await search({sort:"date-posted"})).cached).toBe(false);
    expect((await search({window:"yesterday"})).cached).toBe(false);
    const url="https://www.tiktok.com/@run/video/123";
    expect(permalink("https://m.tiktok.com/@Run/video/123/?share_tracking=aaa#tag")).toBe(url);
    for(const bad of ["https://other.example/@x/video/1", "https://x@tiktok.com/@x/video/1",url+"/private","bad"])
      expect(permalink(bad)).toBe("");
    const info=(url:string)=>t.action(read,{kind:"post.info",params:{platform:"tiktok",url}});
    await info(url);
    expect((await info(url+"?share_tracking=aaa")).cached).toBe(true);
    expect((await info(url.replace("@run","@other"))).cached).toBe(false);
    expect(fixtureCallCount()).toBe(6);
  });

  it("stays within a byte limit on a page of Unicode captions and on nested lists",()=>{
    const captions=Array.from({length:300},()=>({caption:"星".repeat(2000)}));
    for(const data of [captions,{posts:captions},{users:captions,profiles:captions}])
      expect(new TextEncoder().encode(JSON.stringify(slimForCache(data))).byteLength).toBeLessThanOrEqual(CACHE_MAX_BYTES);
    expect(()=>slimForCache({text:"星".repeat(310_000)})).toThrow("too large");
  });

  it("shortens the life of dynamic data and of incomplete responses",()=>{
    expect(maxAge("account.posts",acct)).toBe(6*HOUR);
    expect(maxAge("account.posts",{slot:"inactive"})).toBe(DAY);
    expect(maxAge("account.posts",{slot:"onboarding"})).toBe(HOUR);
    expect(ttlFor("post.info",{postedAt:(now-DAY)/1000},now)).toBe(15*MINUTE);
    expect(ttlFor("post.info",{postedAt:now-10*DAY},now)).toBe(2*HOUR);
    expect(ttlFor("post.transcript",{transcript:""},now)).toBe(15*MINUTE);
    expect(ttlFor("post.transcript",{transcript:"real"},now)).toBe(7*DAY);
    expect(ttlFor("account.posts",[],now)).toBe(30*MINUTE);
  });
});

describe("tenant and environment boundaries",()=>{
  it("never answers an unscoped private read, even a pre-migration hit, and purges independently",async()=>{
    const t=make(),[a,b]=await people(t);
    const query={kind:"account.following",params:{handle:"secretName"}};
    await t.run(ctx=>ctx.db.insert("readCache",{...query,key:'account.following:{"handle":"secretname"}',value:{other:"legacy"},expiresAt:Date.now()+DAY}));
    await expect(t.action(read,query)).rejects.toThrow(/private read/);
    const alice=await t.action(read,{...query,creatorId:a});
    const bob=await t.action(read,{...query,creatorId:b});
    expect(alice.key).not.toEqual(bob.key);
    expect(alice.cached||bob.cached).toBe(false);
    expect(fixtureCallCount()).toBe(2);
    expect((await t.action(read,{...query,creatorId:b})).cached).toBe(true);
    expect((await t.mutation(cache.trim,{}))).toBe(1);
    const privateRows=await t.run(ctx=>ctx.db.query("readCache").collect());
    expect(privateRows).toHaveLength(2);
    for(const row of privateRows) { expect(row.params).toEqual({});expect(row.key).not.toMatch(/secretname/i); }
    await expect(t.query(cache.getFresh,{kind:query.kind,key:bob.key,now:Date.now(),owner:a})).rejects.toThrow(/partition/);
    await t.mutation(internal.account.deletion.purgeRows,{creatorId:a});
    expect(await t.run(ctx=>ctx.db.query("readCache").collect())).toMatchObject([{creatorId:b}]);
    await expect(t.action(read,{...query,creatorId:a})).rejects.toThrow(/unavailable/);
    const url="https://tiktok.com/collection/veryPrivate";
    expect((await partition("account.collection",{url},b)).key).not.toContain(url);
    await expect(partition("account.collection",{url})).rejects.toThrow(/private/);
  });
  it("never treats a recording as live data",async()=>{
    const t=make(),params={platform:"tiktok",handle:"runner"};
    const a=await t.action(read,{kind:"profile",params});
    vi.stubEnv("SCRAPE_FIXTURES","recorded");
    const b=await t.action(read,{kind:"profile",params});
    expect(a.key).not.toBe(b.key);
    expect(b.cached).toBe(false);
    await t.run(ctx=>ctx.db.insert("readCache",{kind:"profile",key:"old",fixture:"recorded",params:{},value:"bad",fetchedAt:now,expiresAt:now+DAY}));
    expect((await t.query(cache.getFresh,{kind:"profile",key:"old",now})).state).toBe("stale");
  });
});

describe("races and outages",()=>{
  const q={key:"x",kind:"post.info",now,params:{}};
  const claim=async(t:ReturnType<typeof make>,at=now)=>{
    const c=await t.mutation(cache.claim,{...q,now:at});
    if(!c.claimed) throw Error("claim failed");
    return c.token;
  };
  const store=(token:string,at=now)=>({key:q.key,kind:q.kind,token,now:at,ttlMs:HOUR,value:{seen:at},credits:10,
    costUsd:.0188,costSource:"endpoint_table" as const,environment:"test"});
  it("fences a late success and failure without erasing a real bill",async()=>{
    const t=make(),first=await claim(t),later=now+STALE_CLAIM_MS;
    expect((await t.mutation(cache.claim,{...q,now:later-1}))).toMatchObject({claimed:false,state:"inFlight"});
    const second=await claim(t,later);
    expect(await t.mutation(cache.fail,{key:q.key,kind:q.kind,token:first,error:"HTTP 404",now:later})).toBe(false);
    expect(await t.mutation(cache.store,store(second,later))).toBe(true);
    expect(await t.mutation(cache.store,store(first))).toBe(false);
    expect(await t.query(cache.getFresh,{key:q.key,kind:q.kind,now:later})).toMatchObject({state:"fresh",value:{seen:later}});
    expect(await t.run(ctx=>ctx.db.query("costEvents").collect())).toHaveLength(2);
  });
  it("a failed refresh never extends the old result and all waiters respect the cooldown",async()=>{
    const t=make(), first=await claim(t);
    await t.mutation(cache.store,store(first));
    const r=await t.mutation(cache.claim,{...q,now:now+2000,force:true,refreshOf:now});
    if(!r.claimed) throw Error("force failed");
    const err="HTTP 503 from https://example.com/verysecret";
    await t.mutation(cache.fail,{kind:q.kind,key:q.key,token:r.token,now:now+3000,error:err});
    for(const force of [true,false]) {
      const c=await t.mutation(cache.claim,{...q,now:now+MINUTE,force});
      expect(c).toMatchObject({claimed:false,state:"failed"});
      expect(JSON.stringify(c)).not.toMatch(/secret|seen/);
    }
    const fresh=now+3*MINUTE;
    const latest=await claim(t,fresh);
    await t.mutation(cache.store,store(latest,fresh));
    expect(await t.mutation(cache.claim,{...q,now:fresh+1,force:true,refreshOf:now})).toMatchObject({claimed:false,state:"fresh"});
  });
  it("physically removes expired values while preserving live claims",async()=>{
    vi.useFakeTimers({now});
    const t=make();
    await claim(t);
    await t.run(ctx=>ctx.db.insert("readCache",{kind:"profile",key:"expired",params:{},value:"old",expiresAt:now}));
    expect(await t.mutation(cache.trim,{})).toBe(1);
    expect(await t.run(ctx=>ctx.db.query("readCache").collect())).toMatchObject([{key:"x"}]);
  });
});

describe("vendor pressure",()=>{
  it("a quota failure slows other cold keys, preserves fresh hits, and allows a balance check",async()=>{
    const t=make();
    const warm={kind:"profile",key:"warm",params:{},now};
    const got=await t.mutation(cache.claim,warm);
    if(!got.claimed) throw Error("claim");
    await t.mutation(cache.store,{kind:warm.kind,key:warm.key,token:got.token,value:{ok:true},now,
      ttlMs:DAY,credits:1,costUsd:.00188,costSource:"endpoint_table",environment:"test"});
    const q={...warm,key:"broken"};
    const token=await t.mutation(cache.claim,q);
    if(!token.claimed) throw Error("claim");
    await t.mutation(cache.fail,{kind:q.kind,key:q.key,token:token.token,now,error:"ScrapeCreators HTTP 402 for https://example.invalid/404"});
    const other={kind:"search.keyword",key:"b",now:now+MINUTE};
    expect(await t.query(cache.getFresh,other)).toMatchObject({state:"failed",error:"ScrapeCreators HTTP 402"});
    expect(await t.mutation(cache.claim,{...other,params:{}})).toMatchObject({claimed:false,state:"failed"});
    expect((await t.query(cache.getFresh,{kind:warm.kind,key:warm.key,now:now+MINUTE})).state).toBe("fresh");
    for(const exempt of [{kind:"vendor.credits"},{kind:"public.watch.v1"},{kind:"drill:profile"},{key:"fixture:spec:b"}])
      expect((await t.mutation(cache.claim,{...other,...exempt,params:{}})).claimed).toBe(true);
    expect((await t.mutation(cache.claim,{...other,now:now+10*MINUTE,params:{}})).claimed).toBe(true);
  });

  it("a 429 honors long retry-after and cannot misclassify a handle as missing",async()=>{
    const {safeIssue}=await import("../cache");
    expect(safeIssue("ScrapeCreators HTTP 503 for https://example.invalid?q=404: not found")).toBe("ScrapeCreators HTTP 503");
    expect(safeIssue("timeout for account_deactivated")).not.toContain("404");
    const t=make(),args={kind:"account.posts",key:"a",params:{},now};
    const c=await t.mutation(cache.claim,args);
    if(!c.claimed) throw Error("claim");
    await t.mutation(cache.fail,{kind:args.kind,key:args.key,now,token:c.token,error:"ScrapeCreators rate limit",retryAfterSec:140});
    expect((await t.mutation(cache.claim,{...args,key:"new",now:now+130000})).claimed).toBe(false);
    expect((await t.mutation(cache.claim,{...args,key:"new",now:now+141000})).claimed).toBe(true);
  });

  it("bills a rejected oversized item without storing that item",async()=>{
    const t=make(),args={kind:"post.info",key:"a",params:{},now};
    const c=await t.mutation(cache.claim,args);
    if(!c.claimed) throw Error("claim");
    const charge={credits:1,costUsd:.00188,costSource:"endpoint_table" as const};
    await t.mutation(cache.fail,{key:args.key,kind:args.kind,token:c.token,now,error:"vendor item too large",charge});
    expect(await t.run(ctx=>ctx.db.query("costEvents").collect())).toMatchObject([{units:1,succeeded:false,failureKind:"payload"}]);
    expect((await t.run(ctx=>ctx.db.query("readCache").first()))?.value).toBeUndefined();
  });

  it("rejects accidental replay of a legacy unpartitioned private row",async()=>{
    const t=make();
    await t.run(ctx=>ctx.db.insert("readCache",{kind:"account.following",key:"old",params:{},value:"secret",fetchedAt:now,expiresAt:now+DAY}));
    expect(await t.query(internal.eval.replay.cached,{kind:"account.following",key:"old"})).toBeNull();
  });
});
