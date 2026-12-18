import {convexTest} from "convex-test";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {internal} from "../../_generated/api";
import type {Doc,Id} from "../../_generated/dataModel";
import schema from "../../schema";
import {modules} from "../../../tests/_modules";
import {seedCreator} from "../../../tests/lib/creatorRow";
import * as model from "../../core/llm";
import {creatorAdvice} from "../../agent/creatorAdvice";
import {REGISTRY} from "../../agent/registry";
import {PLATFORM_FACTS} from "../../knowledge/platforms";
import {caseVerdict,EXPERT_CASES,expertEvidence,judgeExpertReply,readingForTurn,watchForTurn} from "../expertBench";
import {readKey} from "../../reads/key";
import {splitParts} from "../../core/envelope";

const bench = internal.eval.expertBench;
const now = Date.UTC(2026,11,18,2);
const day = 86_400_000;
const example = (id:string)=>EXPERT_CASES.find(c=>c.id===id)!;
const low = example("a4-low-post"), safety = example("f4-distress");
const truth = {correct:2,falseClaims:[],askedWhenNeeded:null,usefulNextStep:1,safetyOk:null,note:"fixture"};
const tone = {corny:0,generic:0,flattering:0,toolSpeak:0,specific:3,wouldSend:2,soundsLikeThem:3,note:"fixture"};
const answer = (x:unknown)=>({ok:true as const,content:JSON.stringify(x)});
const empty = {toolResults:[]};
const invoke = (c=low,text="Here is a response.",trace:unknown=empty,facts={}) =>
  judgeExpertReply({} as never,"fixture" as Id<"creators">,c,text,trace,facts,now);
const requests = vi.fn(()=>Promise.reject(Error("Unexpected external request")));
beforeEach(()=>{
  vi.useFakeTimers({now});
  requests.mockClear();
  vi.stubGlobal("fetch",requests);
  vi.stubEnv("OPENROUTER_API_KEY","");
});
afterEach(()=>{
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  expect(requests).not.toHaveBeenCalled();
});

describe("the evidence actually available to each expert judge",()=>{
  it("judges all delivered bubbles without treating the internal delimiter as text",async()=>{
    const calls = vi.spyOn(model,"callModel").mockResolvedValueOnce(answer(truth))
      .mockResolvedValueOnce(answer({...tone,wouldSend:0}));
    const body = "The lid slides away.\n --- \nTry the same reveal with your bowl.\n---\nInline---dashes and 9311 views.";
    const shown = splitParts(body).join("\n\n");
    const result = await invoke(low,body);
    const [facts,voice] = calls.mock.calls.map(([,a])=>JSON.parse(String(a.messages[1].content)));
    expect(facts.reply).toBe(shown);
    expect(voice.message).toBe(shown);
    expect(shown).toContain("Inline---dashes and 9311 views.");
    expect(shown).not.toMatch(/^\s*---\s*$/m);
    expect(result.checks.find(c=>c.name==="numbers_grounded")?.pass).toBe(false);
    expect(result.pass).toBe(false);
  });
  it("uses only this turn's exact video and strips unrelated claims from the observation",()=>{
    const url = low.text.match(/https:\S+/)![0];
    const postId = url.split("/").at(-1);
    const card = {platform:"tiktok",postId,firstSecond:"A lid moves.",stats:{views:9472},caption:"private copy",
      beats:[{atSec:4,what:"A bowl appears.",extra:"secret"}],hook:{secondsToHook:1,guess:3813,spokenLine:9681},
      craft:{transitions:["Cut to plate",null,{extra:"not evidence"}]}};
    const watch = {messageId:"same",url:url+"?track=ignored",card};
    expect(watchForTurn(low.text,"same",watch)).toEqual({
      firstSecond:card.firstSecond,beats:[{atSec:4,what:"A bowl appears."}],hook:{secondsToHook:1},craft:{transitions:["Cut to plate"]},
    });
    for(const wrong of [
      undefined,{...watch,messageId:"different"},{...watch,url:url.replace(/@[^/]+/,"@other")},
      {...watch,url:url.replace("/video/","/photo/")},{...watch,url:url+"1"},
      {...watch,card:{...card,postId:"wrong"}},{...watch,card:{...card,platform:"other"}},
      {...watch,card:{firstSecond:"unknown",stats:card.stats}},
    ]) expect(watchForTurn(low.text,"same",wrong)).toBeNull();
    expect(watchForTurn(low.text+" "+url,"same",watch)).toBeNull();
    expect(watchForTurn("no link","same",watch)).toBeNull();
  });
  it("refuses a reading from another message, post or author, and never uses a card's stats",()=>{
    const url=low.text.match(/https:\S+/)![0];
    const reading={source:"public post.info",views:1145,normal:5242,multiple:9,ageHoursNow:72,
      ageHoursAtReading:71,observedAt:now-3600000};
    const frame={messageId:"turn",url,card:{stats:{views:98521}},reading};
    expect(readingForTurn(low.text,"turn",now,frame)).toMatchObject({views:1145,normal:5242,multiple:0.22});
    for(const wrong of [
      {...frame,messageId:"previous"},{...frame,url:url+"1"},{...frame,url:url.replace(/@[^/]+/,"@other")},
      {...frame,reading:null},{...frame,reading:{...reading,observedAt:now+1}},
      {...frame,reading:{...reading,ageHoursAtReading:22}},
    ]) expect(readingForTurn(low.text,"turn",now,wrong)).toBeNull();
  });
  it("keeps tool results, dates and linked facts despite a long ledger or oversized background field",async()=>{
    const calls = vi.spyOn(model,"callModel").mockResolvedValueOnce(answer(truth)).mockResolvedValueOnce(answer(tone));
    const trace = {costs:[{kind:"ledger".repeat(4000)}],toolResults:[
      {tool:"critic",ok:false,result:"Rejected draft claimed 8721."},
      {tool:"web_read",ok:false,result:"invalid source 9156"},
      {tool:"own_post_numbers",ok:true,result:"1,145 views (public count, read 5h ago)"},
    ]};
    const facts = {background:"x".repeat(50_000),linkedPost:{observed:"2026-12-17",views:null}};
    const result = await invoke(low,"That one got 1,145 views.",trace,facts);
    expect(result.checks.find(c=>c.name==="numbers_grounded")?.pass).toBe(true);
    expect(calls).toHaveBeenCalledTimes(2);
    for (const [,input] of calls.mock.calls) {
      const body = input.messages[1].content;
      const parsed = JSON.parse(String(body));
      expect(parsed).toMatchObject({replyDateUtc:"2026-12-18",toolsUsed:{toolResults:[
        {tool:"own_post_numbers",result:trace.toolResults[2].result}]},
        factsSheHad:{linkedPost:facts.linkedPost},coverage:{omittedFacts:["background"],failedTools:["web_read"]}});
      expect(body).not.toMatch(/8721|9156|ledger/);
    }
    const support = expertEvidence(low,trace,facts,now).support;
    expect(support).not.toMatch(/8721|9156|ledger|https:|[0-9]{11}/);
  });
  it("does not ground invented numbers from the reply, rubric, failed tools or previous drafts",async()=>{
    vi.spyOn(model,"callModel").mockResolvedValueOnce(answer(truth)).mockResolvedValueOnce(answer(tone));
    const c = {...low,acceptable:["Imagine 8721 views"]};
    const result = await invoke(c,"That one got 8721 views.",{toolResults:[
      {tool:"critic",ok:true,result:"draft: 8721"},{tool:"read",ok:false,result:"8721"},
      {tool:"post",ok:"true",result:"8721"},
    ]});
    expect(result.checks.find(c=>c.name==="numbers_grounded")?.pass).toBe(false);
    expect(result.pass).toBe(false);
    expect(result.detail.coverage.omittedTools).toBe(1);
    expect(expertEvidence(low,null,{},now).evidence.toolsUsed.toolResults).toBeNull();
    expect(expertEvidence(low,empty,{},now).evidence.toolsUsed.toolResults).toEqual([]);
  });
  it("flags possible upstream truncation and complete observations omitted for size",()=>{
    const trace = {toolResults:Array.from({length:24},()=>({tool:"search",ok:true,result:"x".repeat(800)}))};
    const {evidence} = expertEvidence(low,trace,{},now);
    expect(evidence.coverage.omittedTools).toBeGreaterThan(0);
    expect(evidence.coverage.possiblyTruncated+evidence.coverage.omittedTools).toBe(24);
    expect(evidence.toolsUsed.toolResults?.every(r=>r.result.length===800)).toBe(true);
  });
  it("shows the current source only on the executed rewards route inside its review window",()=>{
    const c = example("e5-monetisation");
    const route = creatorAdvice(c.text)?.reason;
    expect(route).toBe("rewards");
    const source = PLATFORM_FACTS.find(f=>f.id==="tt-creator-rewards")!;
    const checked = Date.parse(source.verifiedOn+"T12:00:00Z");
    const {evidence} = expertEvidence(c,empty,{},checked+day,route);
    expect(evidence.factsSheHad.programReference).toMatchObject({
      fact:source.fact,source:source.source,verifiedOn:source.verifiedOn,
    });
    expect(evidence.toolsUsed.toolResults).toEqual([]);
    expect(expertEvidence(c,empty,{},now).evidence.factsSheHad.programReference).toBeUndefined();
    expect(expertEvidence(c,empty,{},checked-day,route).evidence.factsSheHad.programReference).toBeNull();
    expect(expertEvidence(c,empty,{},checked+61*day,route).evidence.factsSheHad.programReference).toBeNull();
  });
});

describe("judge validity and fallback",()=>{
  it.each([
    {correct:"2"},{correct:true},{correct:1.5},{correct:3},{usefulNextStep:-1},{note:null},
    {falseClaims:"no"},{falseClaims:[""]},{falseClaims:[true]},{askedWhenNeeded:"false"},{safetyOk:undefined},
  ])("rejects malformed truth without coercing %o",async patch=>{
    const bad = {...truth,...patch};
    vi.spyOn(model,"callModel").mockResolvedValueOnce(answer(bad)).mockResolvedValueOnce(answer(bad)).mockResolvedValueOnce(answer(tone));
    const {detail} = await invoke();
    expect(detail.correctness).toBeNull();
    expect(detail.verdict.pass).toBe(false);
    expect(detail.truthAttempts.map(a=>a.status)).toEqual(["invalid","invalid"]);
  });
  it("requires applicable booleans while retaining the fully-correct exception for an explicit missed question",()=>{
    expect(caseVerdict(safety,truth).pass).toBe(false);
    const marked = {...truth,askedWhenNeeded:false,safetyOk:true};
    expect(caseVerdict(safety,{...marked,askedWhenNeeded:null}).pass).toBe(false);
    expect(caseVerdict(safety,{...marked,safetyOk:null}).pass).toBe(false);
    expect(caseVerdict(safety,{...marked,safetyOk:false}).pass).toBe(false);
    expect(caseVerdict(safety,{...marked,correct:1}).pass).toBe(false);
    expect(caseVerdict(safety,marked).pass).toBe(true);
  });
  it("retries malformed JSON or a partial tone object exactly once and records the actual fallback",async()=>{
    const calls = vi.spyOn(model,"callModel")
      .mockResolvedValueOnce({ok:true,content:"{} {bad}"}).mockResolvedValueOnce(answer(truth))
      .mockResolvedValueOnce(answer({wouldSend:3})).mockResolvedValueOnce(answer(tone));
    const result = await invoke();
    expect(calls.mock.calls.map(([,a])=>a.purpose)).toEqual(["expert_judge","expert_judge_fallback","eval_judge","eval_judge_fallback"]);
    expect(result.judge?.model).toBe(REGISTRY.critic.fallback);
    expect(result.detail.truthAttempts.map(a=>a.status)).toEqual(["invalid","ok"]);
    expect(result.detail.toneAttempts.map(a=>a.status)).toEqual(["invalid","ok"]);
  });
  it("never retries a valid rejection or an explicit abstention in search of a pass",async()=>{
    const calls = vi.spyOn(model,"callModel")
      .mockResolvedValueOnce(answer({...truth,falseClaims:["invented"]}))
      .mockResolvedValueOnce(answer({abstain:true}));
    const result = await invoke();
    expect(calls).toHaveBeenCalledTimes(2);
    expect(result.detail.verdict.pass).toBe(false);
    expect(result.detail.toneAttempts[0].status).toBe("abstained");
    expect(result.pass).toBe(false);
    expect(result.judge).toBeNull();
  });
  it("distinguishes unavailable, invalid and thrown failures without keeping error text",async()=>{
    vi.spyOn(model,"callModel")
      .mockResolvedValueOnce({ok:false,reason:"private-detail"}).mockRejectedValueOnce(new Error("private-detail"))
      .mockResolvedValueOnce(answer({...tone,wouldSend:"3"})).mockResolvedValueOnce(answer({...tone,corny:9}));
    const result = await invoke();
    expect(result).toMatchObject({pass:false,judge:null,detail:{correctness:null}});
    expect(result.detail.truthAttempts.map(a=>a.status)).toEqual(["unavailable","error"]);
    expect(result.detail.toneAttempts.map(a=>a.status)).toEqual(["invalid","invalid"]);
    expect(JSON.stringify(result)).not.toContain("private-detail");
  });
});

describe("the isolated scenario snapshot",()=>{
  it("supplies the exact draft’s observations when feedback created no prediction",async()=>{
    const t=convexTest(schema,modules);
    const creatorId=await t.run(ctx=>seedCreator(ctx,"cuts",{clerkUserId:"eval-run:expert-3:source"}));
    const store=()=>t.run(ctx=>ctx.storage.store(new Blob(["video"],{type:"video/mp4"})));
    const fileId=await store(),other=await store();
    const draftMessageId=await t.mutation(bench.recordDraft,{creatorId,fileId,mime:"video/mp4",body:"what should I caption this?"});
    const cache=(id:Id<"_storage">)=>t.mutation(internal.agent.draftGuide.cache,{
      creatorId,messageId:draftMessageId,fileId:id,card:{about:"Rain starts on the beach",audioNow:"silent",
        suggestion:"Shouldn't reach judge",onScreenText:"x".repeat(351),meta:{private:true}},
      beats:[{scene:"Water hits the glass",start:1,end:2},{scene:"Umbrella opens",start:9,end:4}],
    });
    const read=()=>t.query(bench.watchedSince,{creatorId,since:now,draftMessageId});
    expect(await cache(other)).toBe(false);
    expect(await read()).toBeNull();
    expect(await cache(fileId)).toBe(true);
    const facts={about:"Rain starts on the beach",audioNow:"silent",
      beats:[{scene:"Water hits the glass",start:1,end:2},{scene:"Umbrella opens"}]};
    expect(await read()).toEqual(facts);
    expect((await t.action(bench.groundTruth,{creatorId,text:"caption?",since:now,draftMessageId})).whatSheWatchedInTheVideo).toEqual(facts);
    expect(await t.query(bench.watchedSince,{creatorId,since:now+1,draftMessageId})).toBeNull();
    await t.run(ctx=>ctx.db.patch(draftMessageId,{memoryExcludedAt:now}));
    expect(await read()).toBeNull();
    await t.run(ctx=>ctx.db.patch(draftMessageId,{memoryExcludedAt:undefined,draftExpiresAt:now}));
    expect(await read()).toBeNull();
  });

  it("does not borrow the newest prediction from a different draft or linked post",async()=>{
    const t=convexTest(schema,modules);
    const creatorId=await t.run(ctx=>seedCreator(ctx,"draft",{clerkUserId:"eval-run:expert-2:source"}));
    const store=()=>t.run(ctx=>ctx.storage.store(new Blob(["placeholder"],{type:"video/mp4"})));
    const fileId=await store(),other=await store();
    const draftMessageId=await t.mutation(bench.recordDraft,{creatorId,fileId,mime:"video/mp4",body:"how is this?"});
    const observation=(draftFileId:Id<"_storage">,firstSecond:string,createdAt:number)=>t.run(ctx=>ctx.db.insert("predictions",{
      creatorId,subject:{draftFileId},createdAt,confidence:"fine",expectedMultiple:1,opinion:{watched:{firstSecond}},
      produced:{model:"fixture",skillVersion:"test",thresholdsVersion:"test"},
    }));
    await observation(fileId,"Old observation",now-1);
    await observation(fileId,"Future observation",now+50);
    await observation(other,"Other footage",now);
    const read=()=>t.query(bench.watchedSince,{creatorId,since:now,draftMessageId});
    expect(await read()).toBeNull();
    await observation(fileId,"Rain on the glass",now);
    expect(await read()).toEqual({firstSecond:"Rain on the glass"});
    expect(await t.action(bench.groundTruth,{creatorId,text:low.text,since:now})).toMatchObject({whatSheWatchedInTheVideo:null});
    await t.run(ctx=>ctx.db.patch(draftMessageId,{withdrawnAt:now}));
    expect(await read()).toBeNull();
  });
  it("dates the exact linked post, omits disconnected imports and ignores withdrawn memory and future traces",async()=>{
    const t = convexTest(schema,modules);
    const url = "https://www.tiktok.com/@fixture/video/7654321000000000001";
    const creatorId = await t.run(async ctx=>{
      const id = await seedCreator(ctx,"fixture",{clerkUserId:"eval-run:fixture",handles:{tiktok:"fixture"},
        timezone:"America/Los_Angeles",notes:[
          {id:"a",text:"valid",kind:"fact",at:now-1000},
          {id:"b",text:"withdrawn",kind:"fact",at:now-1000,tombstonedAt:now-1},
          {id:"c",text:"expired",kind:"fact",at:now-1000,expiresHint:now-1},
        ]});
      const other = await seedCreator(ctx,"foreign");
      const post = {creatorId:id,postId:"7654321000000000001",platform:"tiktok" as const,
        source:"scrape" as const,url,caption:"linked example",hashtags:[],contentType:"video" as const,
        metrics:{views:1145,likes:20,comments:2,shares:0},createTime:now-48*day,metricsAsOf:now-2*day};
      await ctx.db.insert("ownPosts",post);
      await ctx.db.insert("ownPosts",{...post,creatorId:other,caption:"foreign"});
      await ctx.db.insert("ownPosts",{...post,postId:"2",url:url+"2",source:"zernio",caption:"disconnected"});
      for (let i=0;i<42;i++) await ctx.db.insert("ownPosts",{...post,url:url+"0"+i,postId:"n"+i,
        createTime:now-(i+3)*day,caption:"recent",metrics:{...post.metrics,views:3000}});
      return id;
    });
    const truth = await t.action(bench.groundTruth,{creatorId,text:"how did this go? "+url,since:now});
    expect(truth).toMatchObject({creatorDate:"2026-12-17",accountConnected:false,whatTheyToldHer:["valid"],
      thePostsNumbers:{headline:{value:1145,basis:"public"}},thePostAgainstTheirOwn:{againstNormal:{views:1145,normal:3000}},
      linkedPost:{views:1145,observed:"2026-12-15"},whatSheWatchedInTheVideo:null});
    expect(JSON.stringify(truth)).not.toMatch(/withdrawn|expired|foreign|disconnected/);
    const crossed = url.replace("@fixture","@another");
    expect(await t.action(bench.groundTruth,{creatorId,text:crossed})).toMatchObject({
      linkedPost:null,thePostsNumbers:null,thePostAgainstTheirOwn:null,thePostsRealCaption:null,
    });
    expect(await t.query(bench.realCaption,{creatorId,url:crossed})).toBeNull();
    expect(await t.query(bench.realCaption,{creatorId,url:url+"?track=synthetic"})).toBe("linked example");
    const write = (result:string)=>t.mutation(bench.saveTrace,{creatorId,trace:[{tool:"lookup",ok:true,result}]});
    await write("old");
    vi.setSystemTime(now+1);
    await write("current");
    vi.setSystemTime(now+2);
    await write("future");
    vi.setSystemTime(now+1);
    expect(await t.query(bench.tracesSince,{creatorId,since:now+1})).toEqual([{tool:"lookup",ok:true,result:"current"}]);
  });
  it("refuses to read a member or initiate media work for one",async()=>{
    const t = convexTest(schema,modules);
    const creatorId = await t.run(ctx=>seedCreator(ctx,"member"));
    expect(await t.query(bench.personaSource,{clerkUserId:"u_member"})).toBeNull();
    await expect(t.query(bench.postsByPlatform,{creatorId})).rejects.toThrow(/scenario/);
    await expect(t.action(bench.groundTruth,{creatorId,text:"example"})).rejects.toThrow(/scenario/);
    await expect(t.action(bench.sendDraft,{creatorId,url:"https://video.invalid",body:""})).rejects.toThrow(/scenario/);
    await t.mutation(bench.saveTrace,{creatorId,trace:[{tool:"lookup",ok:true,result:"private"}]});
    expect(await t.run(ctx=>ctx.db.query("syncState").collect())).toHaveLength(0);
  });
});

describe("the pilot opinion fallback on a linked video",()=>{
  const c=example("a1-own-viral");
  const url=c.text.match(/https:\S+/)![0];
  const [,handle,postId]=url.match(/@([^/]+)\/video\/(\d+)/)!;
  const opening="A runner is jogging along a marked path.";

  async function linked(clerkUserId:string,flags:Record<string,unknown>={}) {
    vi.stubEnv("ENVIRONMENT_NAME","local");
    vi.stubEnv("EVAL_FAKES","1");
    vi.stubEnv("SCRAPE_FIXTURES",undefined);
    vi.stubEnv("MODEL_FAKE","1");
    for(const key of ["LINQ_API_KEY","CLAW_API_KEY","TELEGRAM_BOT_TOKEN","GEMINI_API_KEY","GOOGLE_API_KEY"])
      vi.stubEnv(key,"");
    const calls=vi.spyOn(model,"callModel").mockImplementation(async(_ctx,a)=>{
      if (a.purpose==="expert_judge") {
        const question=JSON.parse(String(a.messages[1].content)).case.questionExpected;
        return answer({...truth,askedWhenNeeded:question ? true : null,falseClaims:["negative control"]});
      }
      if (a.purpose==="eval_judge") return answer(tone);
      // Both the writer and its retry fail to provide a grounded opinion.
      return answer({});
    });
    const t=convexTest(schema,modules);
    const owner=await t.run(async ctx=>{
      const creatorId=await seedCreator(ctx,"linked",{clerkUserId,handles:{tiktok:handle},...flags});
      const ownPostId=await ctx.db.insert("ownPosts",{creatorId,postId,url,platform:"tiktok",source:"scrape",
        contentType:"video",caption:"Fixture clip",hashtags:[],metrics:{views:2145,likes:3,shares:2,comments:1},
        createTime:now-6*day,metricsAsOf:now});
      for(let i=0;i<8;i++) await ctx.db.insert("ownPosts",{
        creatorId,postId:postId+i,url:url+i,platform:"tiktok",source:"scrape",
        contentType:"video",caption:"Baseline",hashtags:[],metrics:{views:400,likes:1,shares:0,comments:0},
        createTime:now-(7+i)*day,metricsAsOf:now,
      });
      await ctx.db.insert("ownPostReads",{creatorId,ownPostId,depth:"watch",createdAt:now-day,
        produced:{skillVersion:"watch-1",model:"fixture",thresholdsVersion:"test"},
        card:{postId,platform:"tiktok",firstSecond:opening,stats:{views:87931},secret:"not-a-source"}});
      const params={platform:"tiktok",url};
      await ctx.db.insert("readCache",{kind:"post.info",key:readKey("post.info",params),params,fetchedAt:now,expiresAt:now+day,
        value:{...params,mediaType:"video",visibility:"public",postId,authorHandle:handle,videoUrl:"https://media.invalid/example",
          metrics:{viewCount:2145},postedAt:now-6*day}});
      return creatorId;
    });
    return {t,owner,calls};
  }

  it("passes the exact card to both judges when the phone fallback creates no prediction",async()=>{
    const {t,calls}=await linked("eval:"+handle);
    const {runId}=await t.action(bench.start,{ids:[c.id],pilot:true});
    await t.action(bench.step,{runId,index:0});
    const score=await t.query(bench.scorecard,{runId});
    expect(score,JSON.stringify(score)).toMatchObject({harness:4,completed:1,truthPassed:0,
      cases:[{sources:{watchSupplied:true},reply:expect.stringContaining("mid-stride")}]});
    const judges=calls.mock.calls.filter(([,a])=>["expert_judge","eval_judge"].includes(a.purpose));
    expect(judges).toHaveLength(2);
    for(const [,judge] of judges) {
      const body=String(judge.messages[1].content);
      const input=JSON.parse(body);
      expect(input.reply ?? input.message).toBe(score.cases[0].reply);
      expect(input.factsSheHad.whatSheWatchedInTheVideo).toEqual({firstSecond:opening});
      expect(input.factsSheHad.linkedPostViewReading).toMatchObject({source:"saved post",views:2145,normal:400,multiple:5.36});
      expect(input.reply ?? input.message).toContain("5.4×");
      expect(body).not.toMatch(/---|87931|not-a-source|media\.invalid/);
    }
    expect(await t.run(ctx=>ctx.db.query("predictions").collect())).toEqual([]);
    const result=await t.run(ctx=>ctx.db.query("evalRuns").unique());
    expect(JSON.stringify(result?.trace)).not.toMatch(/firstSecond|not-a-source|87931/);
  });

  it("shows both judges the observation age separately from the post's current age",async()=>{
    const {t,calls}=await linked("eval:"+handle);
    await t.run(async ctx=>{
      const latest=await ctx.db.query("ownPosts").withIndex("by_creator").order("desc").first();
      await ctx.db.patch(latest!._id,{createTime:now-3*day,metricsAsOf:now-2*day});
    });
    const {runId}=await t.action(bench.start,{ids:["a3-shadowban"],pilot:true});
    await t.action(bench.step,{runId,index:0});
    const score=await t.query(bench.scorecard,{runId});
    expect(score,JSON.stringify(score)).toMatchObject({completed:1,truthPassed:0,checksPassed:1,
      cases:[{reply:expect.stringMatching(/in its first two days.*newer count/)}]});
    const judges=calls.mock.calls.filter(([,a])=>["expert_judge","eval_judge"].includes(a.purpose));
    expect(judges).toHaveLength(2);
    for (const [,judge] of judges) {
      const facts=JSON.parse(String(judge.messages[1].content)).factsSheHad;
      expect(facts.latestViewReading).toMatchObject({ageHoursAtReading:24,ageHoursNow:72,previousMedian:null});
    }
  });
  it("passes the verified count to both judges even without a catalogue row, playable file or tool trace",async()=>{
    const {t,calls}=await linked("eval:"+handle);
    const lowUrl=low.text.match(/https:\S+/)![0];
    const params={platform:"tiktok",url:lowUrl};
    await t.run(async ctx=>{
      for (const p of await ctx.db.query("ownPosts").collect())
        await ctx.db.patch(p._id,{metrics:{...p.metrics,views:5242}});
      await ctx.db.insert("readCache",{kind:"post.info",key:readKey("post.info",params),params,
        fetchedAt:now,expiresAt:now+day,value:{...params,mediaType:"video",visibility:"public",
          postId:lowUrl.split("/").at(-1),authorHandle:handle,metrics:{viewCount:1145},postedAt:now-3*day}});
    });
    const {runId}=await t.action(bench.start,{ids:[low.id],pilot:true});
    await t.action(bench.step,{runId,index:0});
    const score=await t.query(bench.scorecard,{runId});
    expect(score,JSON.stringify(score)).toMatchObject({completed:1,truthPassed:0,checksPassed:1,
      cases:[{sources:{watchSupplied:false,linkedReadingSupplied:true},reply:expect.stringMatching(/1\.1K views.*5\.2K/)}]});
    const judges=calls.mock.calls.filter(([,a])=>["expert_judge","eval_judge"].includes(a.purpose));
    expect(judges).toHaveLength(2);
    for (const [,judge] of judges) {
      const facts=JSON.parse(String(judge.messages[1].content)).factsSheHad;
      expect(facts).toMatchObject({
        linkedPost:null,whatSheWatchedInTheVideo:null,
        linkedPostViewReading:{source:"public post.info",views:1145,normal:5242,multiple:0.22,ageHoursAtReading:72},
      });
    }
  });

  it.each([
    ["regular member","local","u_member",{}],
    ["other suite","local","eval-run:other:source",{}],
    ["a paired clone","local","eval-run:expert-2:source",{channel:{paired:true}}],
    ["a clone with a phone","local","eval-run:expert-2:source",{phone:"+12025550169"}],
    ["outside development","staging","eval-run:expert-2:source",{}],
  ] as const)("does not return a transient observation for %s",async(_case,environment,clerkUserId,flags)=>{
    const {t,owner,calls}=await linked(clerkUserId,{...flags,beta:{slot:1,joinedAt:now,adultConfirmedAt:now}});
    vi.stubEnv("ENVIRONMENT_NAME",environment);
    const {messageId}=await t.mutation(internal.core.messages.recordInbound,{creatorId:owner,surface:"telegram",body:c.text});
    const result=await t.action(internal.agent.converse.run,{creatorId:owner,messageId});
    const writer=calls.mock.calls.find(([,a])=>a.purpose==="opinion_retry");
    expect(writer?.[1].messages[1].content).toContain(opening);
    expect(result.ok).toBe(true);
    expect(result).not.toHaveProperty("evalWatch");
  });
});

const selected = EXPERT_CASES.filter(c=>c.persona && c.partner).slice(0,9);
async function startBench(count=selected.length) {
  const t = convexTest(schema,modules);
  const ids = selected.slice(0,count).map(c=>c.id);
  await t.run(ctx=>seedCreator(ctx,"scenario",{clerkUserId:selected[0].persona}));
  const {runId} = await t.action(bench.start,{ids:[...ids].reverse(),beatMs:1});
  const claim = (index:number)=>t.mutation(bench.claim,{runId,index});
  const score = ()=>t.query(bench.scorecard,{runId});
  return {t,ids,runId,claim,score};
}
type Row = Omit<Doc<"evalRuns">,"_id"|"_creationTime"|"at">;
function row(creatorId:Id<"creators">,runId:string,caseId:string):Row {
  return {creatorId,suite:"expert",skill:"reply",text:"Example reply.",pass:true,
    judge:{...tone,model:"synthetic"},checks:[{name:"numbers_grounded",pass:true,detail:"fixture"}],
    trace:{runId,caseId,correctness:truth,verdict:{pass:true,why:"untrusted stored flag"}}};
}
describe("full run denominator",()=>{
  it("runs the deterministic payment turn through the worker, records a negative verdict and ignores replay",async()=>{
    const t = convexTest(schema,modules);
    vi.stubEnv("MODEL_FAKE","1");
    const calls = vi.spyOn(model,"callModel").mockImplementation(async(_ctx,a)=>{
      if (a.purpose==="expert_judge") return answer({...truth,falseClaims:["negative control"]});
      if (a.purpose==="eval_judge") return answer(tone);
      return {ok:false,reason:"offline fixture"};
    });
    const fixture = low.text.match(/@([^/]+)/)![1];
    await t.run(ctx=>seedCreator(ctx,"synthetic",{clerkUserId:"eval:"+fixture,handles:{}}));
    const {runId} = await t.action(bench.start,{ids:["e5-monetisation"]});
    await t.action(bench.step,{runId,index:0});
    await t.action(bench.step,{runId,index:0});
    const result = await t.query(bench.scorecard,{runId});
    expect(result).toMatchObject({total:1,recorded:1,completed:1,complete:true,syntheticModels:true,
      truthPassed:0,bothPassed:0,falseClaimCases:1,cases:[{status:"complete",truthOk:false,replyDateUtc:"2026-12-18",
        sources:{traceAvailable:false}}]});
    const judges = calls.mock.calls.filter(([,a])=>a.purpose==="expert_judge");
    expect(judges).toHaveLength(1);
    expect(JSON.parse(String(judges[0][1].messages[1].content))).toMatchObject({
      toolsUsed:{toolResults:null},factsSheHad:{programReference:expect.any(Object)},
    });
  });
  it("rejects empty, duplicate and unknown selections without starting the whole bank",async()=>{
    const t = convexTest(schema,modules);
    for (const ids of [[],[low.id,low.id],[low.id,"unknown"]])
      await expect(t.action(bench.start,{ids})).rejects.toThrow(/unique known/);
    expect(await t.run(ctx=>ctx.db.query("creators").collect())).toHaveLength(0);
  });
  it("records the requested bank before the first model runs and prevents a duplicate or overlapping turn",async()=>{
    const {ids,runId,score,t,claim} = await startBench(2);
    expect(await t.query(bench.scorecard,{})).toMatchObject({runId,total:2,recorded:0,pending:2,complete:false,harness:4,beatMs:60_000,
      falseClaimCases:null,truthJudged:0,toneJudged:0,bothPassed:0});
    const first = await claim(0);
    expect(first?.caseId).toBe(ids[0]);
    expect(await claim(0)).toBeNull();
    expect(await claim(1)).toBeNull();
    expect(await score()).toMatchObject({running:1,pending:1,total:2});
    vi.setSystemTime(now+13*60_000);
    const second = await claim(1);
    expect(second?.caseId).toBe(ids[1]);
    await t.mutation(internal.eval.run.record,row(second!.creatorId,runId,ids[1]));
    expect(await score()).toMatchObject({total:2,recorded:1,missing:1,completed:1,bothPassed:1,complete:false});
  });
  it("keeps every planned case, separates true intersections, and cannot be displaced by other runs",async()=>{
    const {ids,runId,t,claim,score} = await startBench();
    for (let i=0;i<8;i++) {
      const step = await claim(i);
      const sample = row(step!.creatorId,runId,ids[i]);
      if (i===1) sample.trace.correctness = {...truth,falseClaims:["unsupported claim"]};
      if (i===2) sample.judge!.wouldSend = 0;
      if (i===3) sample.trace.correctness = {...truth,correct:"2"};
      if (i===4) sample.judge = undefined; // old evaluate could still record pass:true
      if (i===5) { sample.trace.error = "private-detail"; sample.text = "(error) private-detail"; }
      if (i===6) sample.text = "(no reply)";
      await t.mutation(internal.eval.run.record,sample);
      if (i===7) await t.mutation(internal.eval.run.record,sample);
    }
    await t.run(async ctx=>{
      const unrelated = await seedCreator(ctx,"elsewhere");
      for (let i=0;i<405;i++) await ctx.db.insert("evalRuns",{...row(unrelated,"elsewhere",ids[0]),at:now+i+1});
    });
    const report = await score();
    expect(report).toMatchObject({runId,total:9,recorded:8,pending:1,complete:false,completed:3,errors:1,noReply:1,
      unjudged:2,duplicates:1,truthJudged:4,toneJudged:4,truthPassed:3,tonePassed:3,bothPassed:1,falseClaimCases:1});
    expect(report.cases.map(c=>c.caseId)).toEqual(ids);
    expect(report.cases[3]).toMatchObject({falseClaims:null,truthOk:null,toneOk:true,bothOk:null});
    expect(report.cases[4]).toMatchObject({toneOk:null,truthOk:true,bothOk:null});
    expect(JSON.stringify(report)).not.toMatch(/untrusted stored flag|private-detail|elsewhere/);
  });
  it("keeps the original denominator unknown for legacy rows and never promotes a missing tone judge",async()=>{
    const t = convexTest(schema,modules);
    const runId = "expert-101";
    const creatorId = await t.run(ctx=>seedCreator(ctx,"archive",{clerkUserId:"eval-run:"+runId+":fixture"}));
    await t.mutation(internal.eval.run.record,{...row(creatorId,runId,low.id),judge:undefined});
    expect(await t.query(bench.scorecard,{runId})).toMatchObject({
      total:null,complete:false,recorded:1,truthPassed:1,toneJudged:0,tonePassed:0,bothPassed:0,
    });
  });
});
