/** Production readback, Scout, editor, queue and iMessage. Only model,
 * public transcript and phone providers are synthetic. No outbound network. */
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../../schema";
import * as publicExample from "../../agent/publicWatch";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";

const mock=vi.hoisted(()=>({
  read:vi.fn(),investigate:vi.fn(),critique:vi.fn(),send:vi.fn(),choose:vi.fn(),typing:vi.fn(),
}));
vi.mock("../../reads/read",async()=>{
  const {internalAction}=await import("../../_generated/server");
  const {v}=await import("convex/values");
  return {read:internalAction({args:{creatorId:v.id("creators"),kind:v.string(),params:v.any()},
    handler:async(_,a)=>mock.read(a)})};
});
vi.mock("../../agent/investigate",async original=>({...await original<typeof import("../../agent/investigate")>(),investigate:mock.investigate}));
vi.mock("../../agent/critic",async original=>({...await original<typeof import("../../agent/critic")>(),critique:mock.critique}));
vi.mock("../../core/llm",async original=>({...await original<typeof import("../../core/llm")>(),callModel:mock.choose}));
vi.mock("../../integrations/linq/client",async original=>({
  ...await original<typeof import("../../integrations/linq/client")>(),
  sendMessage:mock.send,shareContactCard:async()=>({ok:true}),startTyping:mock.typing,
}));

const now=Date.UTC(2026,11,10,17), HOUR=3_600_000, DAY=24*HOUR, phone="+12025550145";
const postId="7247812311212094567", url="https://www.tiktok.com/@tt_ella/video/"+postId;
const account={accountId:"private-account-a",platform:"tiktok",username:"tt_ella",canFetchAnalytics:true,needsReconnect:false} as const;
const report={accountId:account.accountId,asOf:now-60_000,syncStatus:"synced",views:900,reach:621,likes:80,comments:4,shares:9,
  saves:null,impressions:null,clicks:null,follows:null,avgWatchMs:null,totalWatchMs:null,skipRatePct:null,durationSec:12};
const body="A spoon stirs.\n---\nThen the bowl tips.";
const {opinion}=internal.agent, {gate,scout,readback}=internal.scout, {editor,messages,telegram}=internal.core;
const success={ok:true,messageId:"local-accepted-1",chatId:"local-chat"};
const pass={pass:true,problems:[],note:""};

beforeEach(()=>{
  vi.useFakeTimers({now});
  for(const [name,value] of Object.entries({MODEL_FAKE:"1",LINQ_API_KEY:"local",LINQ_LINE_NUMBER:"+12025550146",PART_GAP_SCALE:"1"})) vi.stubEnv(name,value);
  vi.stubGlobal("fetch",vi.fn(()=>{throw Error("No network in this suite");}));
  mock.send.mockReset().mockResolvedValue(success);
  mock.typing.mockReset().mockResolvedValue({ok:true});
  mock.read.mockReset().mockResolvedValue({value:{transcript:"spinning the bowl"},fetchedAt:now});
  mock.investigate.mockReset().mockResolvedValue({trace:[],content:JSON.stringify({pick:{
    postId,notable:true,fit:"yes",fitWhy:"The open is clear",message:body,version:{hook:"A bowl turns."},
  }})});
  mock.critique.mockReset().mockResolvedValue(pass);
  mock.choose.mockReset().mockImplementation(async(_ctx,arg)=>{
    const selected=arg.messages[1].content.match(/- id: (\S+)/)?.[1];
    return {ok:true,content:JSON.stringify({pick:selected,why:"Good moment.",text:body})};
  });
});
afterEach(()=>{
  vi.restoreAllMocks();
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals(); vi.unstubAllEnvs();
  vi.clearAllTimers(); vi.useRealTimers();
});

async function world(){
  const t=convexTest(schema,modules);
  const creatorId=await t.run(ctx=>seedCreator(ctx,"ella",{
    beta:{slot:1,adultConfirmedAt:now-30*DAY,joinedAt:now-30*DAY},ownership:"verified",
    plan:{status:"comped",founding:true},channel:{paired:true,kind:"imessage",pairedAt:now-30*DAY},phone,
  }));
  const id={creatorId}, timed={creatorId,now};
  const conn=await t.run(ctx=>ctx.db.insert("connections",{
    creatorId,provider:"zernio",status:"connected",zernioAccountId:account.accountId,zernioAccounts:[account],
    zernioGeneration:1,updatedAt:now-DAY,
  }));
  const post=await t.run(ctx=>ctx.db.insert("ownPosts",{
    creatorId,platform:"tiktok",source:"zernio",contentType:"video",postId,url,caption:"private-cinnamon",hashtags:[],
    metrics:{views:900,likes:80,shares:9,comments:4},metricsAsOf:report.asOf,createTime:now-DAY,
    multiple:2,connected:report,reachMultiple:4,
  }));
  const queue=async()=>{
    const {messageId}=await t.mutation(messages.recordInbound,{...id,surface:"imessage",body:"why? "+url});
    const request={creatorId,messageId,postId,url};
    const current=await t.query(opinion.verifyOwner,{request});
    expect(current).toBeTruthy();
    expect(await t.mutation(opinion.sendOwn,{request,revision:current!.revision,body})).toMatchObject({sent:true});
    return (await outgoing())[0];
  };
  const outgoing=async()=>t.run(async ctx=>(await ctx.db.query("messages").collect()).filter(m=>m.direction==="out"));
  const deliver=(messageId:Id<"messages">)=>t.action(telegram.deliverMessage,{messageId});
  const delayed=()=>t.run(ctx=>ctx.db.patch(conn,{zernioGeneration:2}));
  const disconnect=()=>t.run(ctx=>ctx.db.patch(conn,{status:"needs_reconnect"}));
  const detect=()=>t.mutation(readback.writeWins,timed);
  const draft=()=>t.action(scout.run,id);
  const candidates=async()=>(await t.query(editor.inputs,timed))?.cands;
  const pick=()=>t.action(editor.pick,timed);
  return {t,conn,post,creatorId,id,timed,queue,outgoing,deliver,delayed,disconnect,detect,draft,candidates,pick};
}

describe("revoked owner data can't wait for delivery",()=>{
  it("won't retry an old explanation after a new grant on the same handle",async()=>{
    const w=await world(), m=await w.queue();
    mock.send.mockResolvedValueOnce({ok:false,reason:"try again",retryable:true});
    expect(await w.deliver(m._id)).toMatchObject({delivered:false});
    await w.delayed();
    vi.setSystemTime(now+5*60_000);
    expect(await w.deliver(m._id)).toMatchObject({delivered:true,reason:"post access changed"});
    expect(mock.send).toHaveBeenCalledOnce();
    expect((await w.outgoing())[0]).toMatchObject({withdrawnAt:Date.now(),heldReason:"post access changed"});
  });
  it("discards a detected win before transcript or writing on loss of grant",async()=>{
    const w=await world();
    expect(await w.detect()).toMatchObject({written:1});
    await w.disconnect();
    expect((await w.t.query(gate.railsFor,w.timed))?.candidates).toEqual([]);
    expect(await w.draft()).toMatchObject({sent:false});
    expect(mock.read).not.toHaveBeenCalled();
    expect(mock.investigate).not.toHaveBeenCalled();
  });
});

type Pilot=Awaited<ReturnType<typeof world>>;
const changes={
  removed:(w:Pilot)=>w.t.run(ctx=>ctx.db.patch(w.conn,{zernioRemovedPosts:[{postId,at:now}]})),
  deleted:(w:Pilot)=>w.t.run(ctx=>ctx.db.delete(w.post)),
  promoted:(w:Pilot)=>w.t.run(ctx=>ctx.db.patch(w.post,{promotedAt:now})),
  wrongOwner:(w:Pilot)=>w.t.run(ctx=>ctx.db.patch(w.creatorId,{handles:{tiktok:"other"}})),
  reconnect:(w:Pilot)=>w.disconnect(),
  permission:(w:Pilot)=>w.t.run(ctx=>ctx.db.patch(w.conn,{zernioAccounts:[{...account,canFetchAnalytics:false}]})),
  generation:(w:Pilot)=>w.delayed(),
  swapped:(w:Pilot)=>w.t.run(async ctx=>{
    await ctx.db.patch(w.conn,{zernioAccountId:"new",zernioAccounts:[{...account,accountId:"new"}]});
    await ctx.db.patch(w.post,{connected:{...report,accountId:"new"}});
  }),
};
const names=Object.keys(changes) as (keyof typeof changes)[];
async function win(w:Pilot) {
  expect(await w.detect()).toEqual({written:1});
  const r=await w.draft();
  expect(r,r.reason).toMatchObject({sent:true});
}
async function candidate(w:Pilot,kind:"scout"|"post_read") {
  if(kind==="scout") await win(w);
  else {
    await w.t.run(ctx=>ctx.db.patch(w.post,{reachMultiple:1.2}));
    expect(await w.t.mutation(readback.noticePostRead,w.timed)).toEqual({added:true});
  }
  expect(await w.candidates()).toHaveLength(1);
}

describe("checking the exact source, through the real editor and transport",()=>{
  it.each(names)("does not accept a delayed owner explanation after %s",async change=>{
    const w=await world(), m=await w.queue();
    expect(m.postSource).toEqual({postId,revision:expect.stringMatching(/^[a-f0-9]{64}$/)});
    await changes[change](w);
    expect(await w.deliver(m._id)).toMatchObject({delivered:true,reason:"post access changed"});
    expect(mock.send).not.toHaveBeenCalled();
    expect((await w.outgoing())[0]).toMatchObject({withdrawnAt:now,memoryExcludedAt:now,awaitingAnswer:false});
  });
  it.each(names)("will not put an invalid win in the writer's prompt after %s",async change=>{
    const w=await world();
    expect(await w.detect()).toEqual({written:1});
    await changes[change](w);
    expect(await w.draft()).toMatchObject({sent:false});
    expect(mock.read).not.toHaveBeenCalled();
    expect(mock.investigate).not.toHaveBeenCalled();
    expect(await w.candidates()).toEqual([]);
  });
  it.each(["scout","post_read"] as const)("a %s draft still needs a current post before editor selection",async kind=>{
    const w=await world();
    await candidate(w,kind);
    await changes.generation(w);
    expect(await w.candidates()).toEqual([]);
    expect(await w.pick()).toMatchObject({sent:false});
    expect(mock.choose).not.toHaveBeenCalled();
    expect(await w.outgoing()).toEqual([]);
  });
  it.each(["scout","post_read"] as const)("a %s draft is checked after the editor queues it",async kind=>{
    const w=await world();
    await candidate(w,kind);
    const r=await w.pick();
    expect(r,r.reason).toMatchObject({sent:true});
    const [m]=await w.outgoing();
    expect(m).toMatchObject({kind,postSource:{postId}});
    expect(mock.choose.mock.calls[0][1].messages[1].content).not.toContain(m.postSource!.revision);
    expect(await w.t.mutation(messages.beforePart,{messageId:m._id,partial:false,phone})).toBeNull();
    await changes.removed(w);
    expect(await w.deliver(m._id)).toMatchObject({delivered:true,reason:"post access changed"});
    expect(mock.send).not.toHaveBeenCalled();
  });
  it.each(["explain","scout","post_read"] as const)("sends only the first bubble on revocation during %s",async kind=>{
    const w=await world();
    if(kind==="explain") await w.queue();
    else {
      await candidate(w,kind);
      const r=await w.pick();
      expect(r,r.reason).toMatchObject({sent:true});
    }
    const [m]=await w.outgoing();
    mock.send.mockImplementationOnce(async()=>{await w.disconnect();return success;});
    expect(await w.deliver(m._id)).toMatchObject({delivered:true,reason:"post access changed"});
    expect(mock.send).toHaveBeenCalledOnce();
    expect(mock.typing).not.toHaveBeenCalled();
    const [after]=await w.outgoing();
    expect(after).toMatchObject({deliveredAt:now,body:"A spoon stirs.",memoryExcludedAt:now,awaitingAnswer:false});
    expect(after.buttons).toBeUndefined();
    expect(after.links).toBeUndefined();
    expect(await w.deliver(m._id)).toEqual({delivered:true});
    expect(mock.send).toHaveBeenCalledOnce();
  });
});

describe("private reports and independent public evidence",()=>{
  it("old connected metrics cannot create an alert or the next-day alternative after disconnect",async()=>{
    const w=await world();
    await w.disconnect();
    expect(await w.detect()).toEqual({written:0});
    await w.t.run(ctx=>ctx.db.patch(w.post,{reachMultiple:1.2}));
    expect(await w.t.mutation(readback.noticePostRead,w.timed)).toEqual({added:false});
    expect(await w.candidates()).toEqual([]);
  });
  it("a stale reach-based signal cannot be relabeled as public after a new connection, but the same public link can stand alone",async()=>{
    const w=await world();
    await w.t.run(ctx=>ctx.db.patch(w.post,{source:"scrape",multiple:4.4}));
    expect(await w.detect()).toEqual({written:1});
    const original=await w.t.run(ctx=>ctx.db.query("signals").first());
    await w.disconnect();
    expect((await w.t.query(gate.railsFor,w.timed))?.candidates).toEqual([]);
    await w.t.run(ctx=>ctx.db.delete(original!._id));
    expect(await w.detect()).toEqual({written:1});
    const result=await w.draft();
    expect(result,result.reason).toMatchObject({sent:true});
    const prompt=mock.investigate.mock.calls[0][1].user;
    expect(prompt).toContain("4.4");
    expect(prompt).not.toContain("621");
    expect(prompt).not.toContain(account.accountId);
    expect(prompt).not.toContain(original!.postRevision);
  });
  it("an unrelated public breakout still reaches the editor when an old owner signal was dropped",async()=>{
    const w=await world();
    await w.detect();
    await changes.wrongOwner(w);
    const other="9001000234", link="https://www.tiktok.com/@another/video/"+other;
    await w.t.run(ctx=>ctx.db.insert("signals",{
      ...w.id,kind:"breakout",url:link,sourcePostIds:[other],score:5,corroboration:{accounts:2,soundRising:false},
      verdict:"pending",why:"An overhead shot",thresholdsVersion:"test",createdAt:now,
    }));
    const observed = vi.spyOn(publicExample,"linkedWatch").mockResolvedValueOnce({
      post:null,card:{firstSecond:"An overhead bowl.",firstThree:"Hands take the lid off."},
    });
    mock.investigate.mockResolvedValueOnce({trace:[],content:JSON.stringify({pick:{
      postId:other,notable:true,fit:"yes",fitWhy:"A clear first shot",message:"Try the overhead shot.",version:{hook:"A bowl appears.",sourceMoment:"overhead bowl",first:"Point a phone straight down at the plate.",payoff:"Lift the lid to show your snack."},
    }})});
    const result=await w.draft();
    expect(result,result.reason).toMatchObject({sent:true});
    expect(mock.read).not.toHaveBeenCalled(); // no transcript for a discovery
    expect(observed).toHaveBeenCalledOnce();
    expect(observed.mock.calls[0][2].url).toBe(link);
    expect(mock.investigate.mock.calls[0][1].user).not.toContain(url);
    const pick=await w.pick();
    expect(pick,pick.reason).toMatchObject({sent:true});
    const [m]=await w.outgoing();
    expect(m.postSource).toBeUndefined();
    await w.delayed();
    expect(await w.deliver(m._id)).toMatchObject({delivered:true});
    expect(mock.send).toHaveBeenCalledOnce();
  });
  it("the public-reference fallback cannot send a skipped private win as a casual tip",async()=>{
    const w=await world();
    await w.detect();
    mock.investigate.mockResolvedValueOnce({trace:[],content:JSON.stringify({pick:null,forYou:{postId,line:"Old report"}})});
    expect(await w.draft()).toMatchObject({sent:false});
    expect(await w.candidates()).toEqual([]);
    expect(await w.outgoing()).toEqual([]);
  });
});

describe("changes during the pipeline",()=>{
  it.each(["read","investigate","critique"] as const)("a disconnect during %s leaves no idea or draft",async step=>{
    const w=await world();
    await w.detect();
    mock[step].mockImplementationOnce(async()=>{
      await w.disconnect();
      if(step==="read") return {value:{transcript:"late read"}};
      if(step==="critique") return pass;
      return {trace:[],content:JSON.stringify({pick:{postId,notable:true,fit:"yes",message:body,version:{},fitWhy:"fine"}})};
    });
    expect(await w.draft()).toMatchObject({sent:false,reason:"post access changed"});
    expect(mock[step]).toHaveBeenCalledOnce();
    if (step==="read") expect(mock.investigate).not.toHaveBeenCalled();
    if (step==="investigate") expect(mock.critique).not.toHaveBeenCalled();
    expect(await w.t.run(ctx=>ctx.db.query("ideas").collect())).toEqual([]);
    expect(await w.candidates()).toEqual([]);
  });
  it.each(["scout","post_read"] as const)("prevents a %s send after a change of grant during editor selection",async kind=>{
    const w=await world();
    await candidate(w,kind);
    const [n]=(await w.candidates())!;
    mock.choose.mockImplementationOnce(async()=>{
      await w.delayed();
      return {ok:true,content:JSON.stringify({pick:n.id,why:"Good moment.",text:body})};
    });
    expect(await w.pick()).toMatchObject({sent:false,reason:"post access changed"});
    expect(await w.outgoing()).toEqual([]);
    expect(await w.t.mutation(messages.send,{...w.id,body,kind,proactive:true,surface:"imessage",
      links:[url],postSource:n.postSource,dedupeKey:"replay"})).toMatchObject({sent:false,held:"post access changed"});
    expect(await w.outgoing()).toEqual([]);
  });
  it("STOP trumps even valid owner proof",async()=>{
    const w=await world(), m=await w.queue();
    expect(await w.t.mutation(internal.core.imessage.receiveInbound,{
      ...w.id,body:"STOP",kind:"optout",phone,channelMessageId:"stop-test",
    })).toMatchObject({recorded:true});
    expect(await w.deliver(m._id)).toMatchObject({delivered:true});
    expect(mock.send).not.toHaveBeenCalled();
    const c=await w.t.run(ctx=>ctx.db.get(w.creatorId));
    expect(c?.channel.optedOutAt).toBeDefined();
  });
  it("new quiet settings apply to an already queued proactive win",async()=>{
    const w=await world();
    await candidate(w,"scout");
    expect(await w.pick()).toMatchObject({sent:true});
    const [m]=await w.outgoing();
    await w.t.run(ctx=>ctx.db.patch(w.creatorId,{attentionPace:"asked"}));
    expect(await w.deliver(m._id)).toMatchObject({delivered:true,reason:expect.stringMatching(/ask/)});
    expect(mock.send).not.toHaveBeenCalled();
  });
  it("does not attach a source to an unrelated reply",async()=>{
    const w=await world();
    const m=await w.t.mutation(messages.send,{...w.id,body:"Got it.",surface:"imessage",kind:"reply",dedupeKey:"unrelated"});
    await w.disconnect();
    expect(await w.deliver(m.messageId!)).toMatchObject({delivered:true});
    expect(mock.send).toHaveBeenCalledOnce();
    expect((await w.outgoing())[0].postSource).toBeUndefined();
  });
});

describe("previously queued work without an owner revision",()=>{
  it.each(["scout","post_read","explain"] as const)("fails closed for an old %s message",async kind=>{
    const w=await world();
    if(kind==="explain") await w.queue();
    else {
      await candidate(w,kind);
      expect(await w.pick()).toMatchObject({sent:true});
    }
    const [m]=await w.outgoing();
    await w.t.run(ctx=>ctx.db.patch(m._id,{postSource:undefined}));
    expect(await w.deliver(m._id)).toMatchObject({delivered:true,reason:"post access changed"});
    expect(mock.send).not.toHaveBeenCalled();
  });

  it("drops an old pending win without ownership information even with the same handle",async()=>{
    const w=await world();
    await w.detect();
    await w.t.run(async ctx=>{
      const s=await ctx.db.query("signals").first();
      await ctx.db.patch(s!._id,{postRevision:undefined});
    });
    expect(await w.draft()).toMatchObject({sent:false});
    expect(mock.read).not.toHaveBeenCalled();
    expect(mock.investigate).not.toHaveBeenCalled();
  });

  it("declines an editor replay for a different account, post number or URL",async()=>{
    const w=await world();
    await candidate(w,"post_read");
    const [n]=(await w.candidates())!;
    const other=await w.t.run(ctx=>seedCreator(ctx,"other",{
      handles:{tiktok:account.username},beta:{slot:2,adultConfirmedAt:now-DAY,joinedAt:now-DAY},
      channel:{paired:true,kind:"imessage",pairedAt:now-30*DAY},
    }));
    const args={...w.id,proactive:true,kind:"post_read",surface:"imessage" as const,body,dedupeKey:"pick:test",
      links:[url],postSource:n.postSource};
    for (const change of [{creatorId:other},{links:[url+"9"]},{postSource:{...n.postSource!,postId:postId+"9"}}]) {
      expect(await w.t.mutation(messages.send,{...args,...change})).toMatchObject({sent:false,held:"post access changed"});
    }
    expect(await w.outgoing()).toEqual([]);
  });
});
