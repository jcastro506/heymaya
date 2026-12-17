import {convexTest} from "convex-test";
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {modules} from "../../../tests/_modules";
import {seedCreator} from "../../../tests/lib/creatorRow";
import schema from "../../schema";
import {internal} from "../../_generated/api";
import {fixtureCallCount,resetFixtureClients} from "../../reads/read";
import {KINDS} from "../../reads/kinds";
import {fixtureKey,partition} from "../../reads/policy";
import {retryableWatchIssue,watchRepairDelay} from "../sampler";

const now = Date.UTC(2026,10,3,17);
const sampler = internal.scout.sampler;
beforeEach(()=>{
  vi.useFakeTimers();vi.setSystemTime(now);
  vi.stubEnv("SCRAPE_FIXTURES","spec");
  vi.stubEnv("ENVIRONMENT_NAME","test");
  resetFixtureClients();
});
afterEach(()=>{vi.useRealTimers(); vi.unstubAllEnvs(); resetFixtureClients();});

async function setup(count=5,failures=1,reason="ScrapeCreators timed out",ttl=120_000) {
  const t = convexTest(schema,modules);
  const owner = await t.run(ctx=>seedCreator(ctx,"qa",{channel:{paired:true}}));
  const ids = [];
  for(let i=0;i<count;i++) {
    const handle = "test"+i;
    const kind = "account.posts";
    const normalized = KINDS[kind].normalize({handle,platform:"tiktok"});
    const key = fixtureKey((await partition(kind,normalized)).key,"spec");
    ids.push(await t.run(async ctx=>{
      if (i<failures) await ctx.db.insert("readCache",{kind,key,params:{},expiresAt:now+ttl,error:reason});
      return ctx.db.insert("trackedAccounts",{creatorId:owner,handle,platform:"tiktok",status:"active",addedBy:"creator",baselineN:0,createdAt:now});
    }));
  }
  const batch = (await t.query(sampler.watchPage,{})).groups;
  const pending = async ()=>t.run(async ctx=>(await ctx.db.system.query("_scheduled_functions").collect())
    .filter(j=>j.name.includes("sampler") && j.state.kind==="pending"));
  const run = () => t.action(sampler.run,{batch});
  const drain = () => t.finishAllScheduledFunctions(()=>vi.runAllTimers());
  const report = () => t.action(internal.scout.discovery.report,{since:now,until:Date.now()+1});
  return {t,ids,batch,owner,run,pending,drain,report};
}

describe("isolated timeouts across a watchlist",()=>{
  it("separates transient failures from permission, budget, malformed and permanent results",()=>{
    for(const x of ["Function execution timed out (maximum duration: 1s)","ScrapeCreators timed out","HTTP 503",
      "in-flight wait exceeded","vendor unavailable"]) expect(retryableWatchIssue(x)).toBe(true);
    for(const x of ["HTTP 401","HTTP 402","HTTP 403","HTTP 404 not found","HTTP 429","invalid handle",
      "out of credits","unreadable vendor page","rate limit","not a valid video","SCRAPE_CREATORS_API_KEY missing"])
      expect(retryableWatchIssue(x)).toBe(false);
    const times = Array.from({length:30},(_,i)=>watchRepairDelay("key"+i));
    expect(Math.min(...times)).toBeGreaterThan(120_000);
    expect(Math.max(...times)).toBeLessThan(240_000);
    expect(new Set(times).size).toBeGreaterThan(20);
  });
  it("pays for just the missing group after a transient error and preserves the failed observation",async()=>{
    const {run,pending,drain,report} = await setup();
    const first = await run();
    expect(first.failed).toBe(1);
    expect(first.counts).toMatchObject({successful:4,retryQueued:1});
    const queued = await pending();
    expect(queued).toHaveLength(1);
    expect(queued[0].scheduledTime).toBeGreaterThan(now+120_000);
    expect(fixtureCallCount()).toBe(4);
    await drain();
    expect(await pending()).toHaveLength(0);
    expect(fixtureCallCount()).toBe(5);
    expect((await report()).sampler).toMatchObject({successful:5,subscriptions:5,requested:6,readFailures:1,
      retryAttempts:1,retryQueued:1,retryCompletions:1,publicationFailures:0});
  });
  it("does nothing after the creator stops watching or another pass finishes first",async()=>{
    const {run,t,ids,drain,report}=await setup(7,2);
    expect((await run()).counts?.retryQueued).toBe(2);
    await t.run(async ctx=>{
      await ctx.db.delete(ids[0]);
      await ctx.db.patch(ids[1],{lastSampledAt:now});
    });
    await drain();
    expect(fixtureCallCount()).toBe(5);
    expect((await report()).sampler).toMatchObject({successful:5,readFailures:2,retryAttempts:0,retryQueued:2});
  });
  it("does not repeat a second failure or cascade through the rest of the batch",async()=>{
    const {run,drain,report}=await setup(8,3,"ScrapeCreators HTTP 503",3_600_000);
    expect((await run()).counts?.retryQueued).toBe(2);
    await drain();
    expect(fixtureCallCount()).toBe(5);
    expect((await report()).sampler).toMatchObject({successful:5,readFailures:5,retryQueued:2,retryAttempts:2,retryCompletions:0});
  });
  it.each([[5,5,"timed out"],[4,2,"timed out"],[5,1,"ScrapeCreators HTTP 429"],
    [5,1,"ScrapeCreators out of credits"],[5,1,"HTTP 404 not found"]] as const)(
    "does not accelerate a systemic failure or a blocked source (%d/%d %s)",async(count,n,msg)=>{
      const {run,pending} = await setup(count,n,msg);
      expect((await run()).counts?.retryQueued).toBe(0);
      expect(await pending()).toEqual([]);
    });
  it("does not turn a creator's onboarding request into a background retry",async()=>{
    const {t,owner,batch,pending}=await setup();
    const result = await t.action(sampler.run,{creatorId:owner,batch});
    expect(result.counts?.retryQueued).toBe(0);
    expect(await pending()).toEqual([]);
  });
});
