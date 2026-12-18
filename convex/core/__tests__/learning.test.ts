import { convexTest } from "convex-test";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import schema from "../../schema";
import { api, internal } from "../../_generated/api";
import type { Doc,Id } from "../../_generated/dataModel";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { concernReply, disclosedBoost, experiment, reachConcern, reachReading, spokenCount } from "../learning";
import { normalReach } from "../../connections/sync";
import { DAY_MS } from "../../lib/cutList";

const now=Date.UTC(2026,11,15,13);
function post(creatorId:Id<"creators">,i:number) {
  return {creatorId,platform:"tiktok" as const,postId:String(10000000000+i),createTime:now-(3+i)*DAY_MS,
    url:"https://www.tiktok.com/@tt_x/video/"+(10000000000+i),contentType:"video" as const,
    durationSec:i%2 ? 25:10,caption:"post "+i,hashtags:[],metrics:{views:i%2 ? 200+i:400+i,likes:1,comments:1,shares:1},
    metricsAsOf:now,source:"scrape" as const};
}
function rows(n=6) {
  return Array.from({length:n},(_,i)=>({...post("creator" as Id<"creators">,i),_id:("post"+i) as Id<"ownPosts">,_creationTime:i}));
}
async function setup() {
  const t=convexTest(schema,modules);
  const ids=await t.run(async ctx=>{
    const me=await seedCreator(ctx,"x",{beta:{slot:1,joinedAt:now,adultConfirmedAt:now}});
    const other=await seedCreator(ctx,"y");
    const posts:Id<"ownPosts">[]=[];
    for(let i=0;i<6;i++) posts.push(await ctx.db.insert("ownPosts",post(me,i)));
    const foreign=await ctx.db.insert("ownPosts",post(other,10));
    return {me,other,posts,foreign};
  });
  await t.mutation(internal.onboarding.ingest.computeMultiples,{creatorId:ids.me});
  const app=t.withIdentity({subject:"u_x"});
  const send=async (body:string,at=Date.now())=>{
    const r=await t.mutation(internal.core.imessage.receiveInbound,{creatorId:ids.me,body,kind:"inbound",ts:at,channelMessageId:String(at)});
    return r.messageId!;
  };
  return {t,app,...ids,send};
}

beforeEach(()=>{vi.useFakeTimers({now});vi.stubEnv("MODEL_FAKE","1");});
afterEach(()=>{vi.clearAllTimers();vi.useRealTimers();vi.unstubAllEnvs();});

describe("a small experiment, not a diagnosis",()=>{
  it("uses equal groups and shows all contributing posts with no causal or retention claim",()=>{
    const e=experiment(rows(7),now)!;
    expect(e.shorter).toMatchObject({count:3,median:402,postIds:["post0","post2","post4"]});
    expect(e.longer).toMatchObject({count:3,median:203});
    expect(e.result).toBe("shorter");
    expect(e.caution).toMatch(/can’t tell/);
    expect(e.change).not.toMatch(/will |retention|algorithm/i);
    expect(experiment(rows().map(x=>({...x,metrics:{...x.metrics,views:300}})),now)?.result).toBe("similar");
  });
  it("requires enough eligible examples, comparable ages, known duration and up-to-date observations",()=>{
    const samples=rows();
    expect(experiment(samples.slice(1),now)).toBeNull();
    for (const extra of [{promotedAt:now},{durationSec:undefined},{durationSec:49},{createTime:now-DAY_MS},
      {createTime:now-30*DAY_MS},{metricsAsOf:now-10*DAY_MS},{contentType:"photo"},{platform:"instagram"}])
      expect(experiment([{...samples[0],...extra} as Doc<"ownPosts">,...samples.slice(1)],now)).toBeNull();
    expect(normalReach([{connected:{reach:2}},{connected:{reach:4}},{connected:{reach:900},promotedAt:1}])).toBeNull();
  });
  it("labels estimates without announcing an unreached milestone",()=>{
    expect([0,999,1000,5608,998900,1000000,7305988].map(n=>spokenCount(n))).toEqual([
      "0","999","1K","about 5.6K","just under 1M","1M","about 7.3M",
    ]);
  });
  it("does not turn a dip into a claim about moderation, distribution, or an algorithm",()=>{
    for (const s of ["my views died this week. am i shadowbanned?", "am i shadow banned", "Is TikTok suppressing me?"]) expect(reachConcern(s)).toBe(true);
    const r=concernReply(rows(),now);
    expect(r).toMatch(/400 views[\s\S]*5 settled[\s\S]*205/);
    expect(r).toMatch(/notice/);
    expect(r).not.toMatch(/awful|a drop|resetting|variance|certainly|algorithm|punish|definitely/);
    expect(r.split("\n---\n")).toHaveLength(2);
    expect(concernReply([],now)).not.toMatch(/\d/);
    expect(concernReply(rows(),now+10*DAY_MS)).not.toMatch(/\d/);
  });
  it("distinguishes a three-day-old post from its one-day-old reading",()=>{
    const posts=rows();
    posts[0].metricsAsOf=now-2*DAY_MS;
    expect(reachReading(posts,now)).toEqual({
      views:400,ageHoursAtReading:24,ageHoursNow:72,previousMedian:null,
    });
    const reply=concernReply(posts,now);
    expect(reply).toMatch(/400 views.*in its first two days.*newer count/);
    expect(reply).not.toMatch(/still early|under two days old|median/);
    expect(reply).toMatch(/For You feed/);
    posts[0].createTime=now-DAY_MS;
    posts[0].metricsAsOf=now;
    expect(concernReply(posts,now)).toMatch(/still early/);
  });
  it("distinguishes a disclosed boost from hypothetical, sponsored, negative or ambiguous questions",()=>{
    for(const s of ["i paid to promote my last post, does that mess up how you read my numbers?", "I boosted this.", "this post was promoted", "I used TikTok Promote on that"]) expect(disclosedBoost(s),s).toBe(true);
    for(const s of ["I got paid to promote this brand","should i boost this?","what if I boosted this","I never boosted this", "i paid my friend", "i promoted my store", "my last caption said 'i boosted this'"]) expect(disclosedBoost(s)).toBe(false);
  });
  it("recalculates on a creator's correction, omits the marked post, and rejects conflicting stale settings and other accounts",async()=>{
    const {t,app,posts,foreign,me}=await setup();
    const id=posts[0];
    expect((await app.query(api.ui.analytics,{}))?.experiment).not.toBeNull();
    expect((await app.mutation(api.core.learning.promotion,{id:foreign,on:true,revision:0})).ok).toBe(false);
    expect((await t.mutation(api.core.learning.promotion,{id,on:true,revision:0})).ok).toBe(false);
    expect((await app.mutation(api.core.learning.promotion,{id,on:true,revision:0})).ok).toBe(true);
    const record=await app.query(api.ui.post,{id});
    expect(record).toMatchObject({promoted:true,multiple:null,read:null});
    expect((await app.query(api.ui.analytics,{}))?.experiment).toBeNull();
    expect((await t.run(ctx=>ctx.db.get(posts[1])))?.multiple).toBe(0.98);
    expect((await t.query(internal.agent.opinion.ownHistory,{creatorId:me})).posts).toHaveLength(5);
    expect((await app.mutation(api.core.learning.promotion,{id,on:false,revision:0})).ok).toBe(false);
    expect((await app.mutation(api.core.learning.promotion,{id,on:false,revision:record!.promotionRevision})).ok).toBe(true);
    expect((await app.mutation(api.core.learning.promotion,{id,on:true,revision:0})).ok).toBe(false);
    expect((await app.query(api.ui.analytics,{}))?.experiment?.shorter.median).toBe(402);
  });
  it.each(["waiting","failed","removed","repaired","late"] as const)("cannot infer a promotion from a link when the question was %s",async reason=>{
    const {t,app,send,posts,me}=await setup();
    const first=await send("I boosted my last post. does that matter?");
    await t.action(internal.agent.converse.run,{creatorId:me,messageId:first});
    const menu=await t.run(ctx=>ctx.db.query("messages").withIndex("by_creator_and_dedupe",q=>
      q.eq("creatorId",me).eq("dedupeKey","boost-ask:"+first)).unique());
    expect(menu).toBeTruthy();
    await t.run(ctx=>ctx.db.patch(menu!._id,{
      deliveredAt:reason==="waiting"?undefined:now+(reason==="late"?100:1),
      failedReceiptAt:reason==="failed"?now+2:undefined,
      contactEpoch:reason==="repaired"?99:0,
      memoryExcludedAt:reason==="removed"?now+2:undefined,
    }));
    vi.setSystemTime(now+12);
    const {url, postId}=post(me,2);
    const messageId=await send(url);
    vi.setSystemTime(now+200);
    const result=await t.mutation(internal.core.learning.fromLink,{creatorId:me,postId,url,messageId});
    expect(result.ok).toBe(false);
    expect((await app.query(api.ui.post,{id:posts[2]}))?.promoted).toBe(false);
  });
  it("asks for a link in Messages, applies it only to that post, and cannot reverse a later app correction on replay",async()=>{
    const {t,app,send,posts,me}=await setup();
    const query=await send("I boosted my last post. does that matter?");
    const run=async(messageId:Id<"messages">)=>t.action(internal.agent.converse.run,{creatorId:me,messageId});
    await run(query);
    expect((await app.query(api.ui.post,{id:posts[0]}))?.promoted).toBe(false);
    const menu=await t.run(ctx=>ctx.db.query("messages").withIndex("by_creator_and_dedupe",q=>
      q.eq("creatorId",me).eq("dedupeKey","boost-ask:"+query)).unique());
    expect(menu).toBeTruthy();
    await t.run(ctx=>ctx.db.patch(menu!._id,{deliveredAt:now+1}));
    vi.setSystemTime(now+12);
    const target=await send(post(me,2).url);
    await run(target);
    const state=await app.query(api.ui.post,{id:posts[2]});
    expect(state?.promoted).toBe(true);
    const close=await app.mutation(api.core.learning.promotion,{id:posts[2],on:false,revision:state!.promotionRevision});
    expect(close.ok).toBe(true);
    await run(target);
    expect((await app.query(api.ui.post,{id:posts[2]}))?.promoted).toBe(false);
  });
});
