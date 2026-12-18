/** The same account and source must still be available at every point an
 * opinion can read, save or send. No live models, phone or social credentials. */
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../../schema";
import { internal } from "../../_generated/api";
import type { Doc } from "../../_generated/dataModel";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";

const stubs=vi.hoisted(()=>({read:vi.fn(),investigate:vi.fn(),critique:vi.fn(),fetchMedia:vi.fn(),watchMedia:vi.fn()}));
vi.mock("../../reads/read",async()=>{
  const {internalAction}=await import("../../_generated/server");
  const {v}=await import("convex/values");
  return {read:internalAction({args:{creatorId:v.id("creators"),kind:v.string(),params:v.any(),force:v.optional(v.boolean()),refreshOf:v.optional(v.number())},
    handler:async(_,a)=>stubs.read(a)})};
});
vi.mock("../investigate",async original=>({...await original<typeof import("../investigate")>(),investigate:stubs.investigate}));
vi.mock("../critic",async original=>({...await original<typeof import("../critic")>(),critique:stubs.critique}));
vi.mock("../../core/scheduler",async original=>({...await original<typeof import("../../core/scheduler")>(),deliverNow:vi.fn()}));
vi.mock("../../integrations/gemini/client",async original=>({
  ...await original<typeof import("../../integrations/gemini/client")>(),fetchMedia:stubs.fetchMedia,watchMedia:stubs.watchMedia,
}));

const NOW = Date.UTC(2026, 11, 10, 17), DAY = 86_400_000;
const postId = "7247812311212094567";
const url = "https://www.tiktok.com/@tt_ella/video/" + postId;
const secret = "cinnamon-only-visible-to-this-account";
const account = { accountId:"account-a", platform:"tiktok", username:"tt_ella", canFetchAnalytics:true, needsReconnect:false } as const;
const report = {
  accountId:account.accountId, asOf:NOW-60_000, syncStatus:"synced", views:900, reach:621, likes:80, comments:4, shares:9,
  saves:null, impressions:null, clicks:null, follows:null, avgWatchMs:null, totalWatchMs:null, skipRatePct:null, durationSec:12,
};
const card = {postId,platform:"tiktok",firstSecond:"A spoon stirs " + secret};
const produced = { model:"synthetic", thresholdsVersion:"t", skillVersion:"t" };
const opinion = internal.agent.opinion;
const watch = internal.onboarding.watch;
const tools = internal.agent.toolsData;
const link={platform:"tiktok" as const,handle:"tt_ella",postId,url};
const info={platform:"tiktok",authorHandle:"tt_ella",postId,url,mediaType:"video",videoUrl:"https://video.invalid/example",
  visibility:"public",metrics:{viewCount:800},caption:"public footage",postedAt:NOW-4*DAY,videoDurationSec:12};
const actionReply={trace:[],content:JSON.stringify({
  confidence:"solid",message:"Try opening on the spoon. Did you share this one anywhere else?",
  question:"Did you share this one anywhere else?",citations:[{stat:"publicSnapshot",value:800}],
})};
const pass={pass:true,problems:[],note:""};

beforeEach(()=>{
  vi.useFakeTimers({now:NOW});
  vi.stubEnv("MODEL_FAKE","1");
  vi.stubEnv("GOOGLE_API_KEY","");
  vi.stubEnv("GEMINI_API_KEY","");
  vi.stubGlobal("fetch",vi.fn(()=>{throw Error("No network in this suite");}));
  stubs.read.mockReset().mockResolvedValue({value:info,fetchedAt:NOW,key:"local"});
  stubs.investigate.mockReset().mockResolvedValue(actionReply);
  stubs.critique.mockReset().mockResolvedValue(pass);
  stubs.fetchMedia.mockReset().mockResolvedValue({ok:false,reason:"no file"});
  stubs.watchMedia.mockReset().mockResolvedValue({ok:true,text:JSON.stringify(card),usage:{costUsd:0,promptTokens:1,outputTokens:1}});
});
afterEach(()=>{
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllTimers();
  vi.useRealTimers();
});

async function world() {
  const t=convexTest(schema,modules);
  const creatorId=await t.run(ctx=>seedCreator(ctx,"ella",{
    beta:{slot:1,adultConfirmedAt:NOW-30*DAY,joinedAt:NOW-30*DAY},ownership:"verified",
    plan:{status:"comped",founding:true},channel:{paired:true,kind:"imessage",pairedAt:NOW-30*DAY},
  }));
  const conn=await t.run(ctx=>ctx.db.insert("connections",{
    creatorId,provider:"zernio",status:"connected",zernioAccountId:account.accountId,zernioAccounts:[account],
    zernioGeneration:1,updatedAt:NOW-DAY,
  }));
  const add=(changes:Partial<Doc<"ownPosts">>={})=>t.run(ctx=>ctx.db.insert("ownPosts",{
    creatorId,platform:"tiktok",source:"zernio",contentType:"video",postId,url,caption:secret,hashtags:[],
    metrics:{views:900,likes:80,shares:9,comments:4},metricsAsOf:report.asOf,createTime:NOW-4*DAY,
    sample:["recent"],multiple:2,connected:report,reachMultiple:9,...changes,
  }));
  const ownPostId=await add();
  const ids={creatorId,ownPostId};
  const scope={creatorId,postId};
  const watchId=await t.run(ctx=>ctx.db.insert("ownPostReads",{
    ...ids,depth:"watch",card,createdAt:NOW-1000,produced,
  }));
  await t.run(ctx=>ctx.db.insert("predictions",{
    creatorId,subject:{ownPostId,url},confidence:"strong",expectedMultiple:1.8,outcomeMultiple:2,
    opinion:{},produced,createdAt:NOW,
  }));
  const snapshot = async()=>({
    history:await t.query(opinion.ownHistory,{creatorId}),
    craft:await t.query(opinion.ownCraft,{creatorId}),
    linked:await t.query(opinion.ownPostByUrl,scope),
    pack:await t.query(opinion.packFor,ids),
    scout:await t.query(opinion.packForPostId,scope),
    post:await t.query(watch.postById,ids),
    cached:await t.query(watch.priorWatch,ids),
    reads:await t.query(watch.readsFor,{creatorId}),
    caption:await t.query(tools.ownRhymes,{creatorId,query:"cinnamon"}),
    semantic:await t.query(tools.postsByIds,{creatorId,ids:[ownPostId]}),
  });
  return {t,creatorId,conn,ownPostId,ids,scope,add,snapshot,watchId};
}

const hidden={
  linked:null,pack:null,scout:null,post:null,cached:null,reads:[],caption:[],semantic:[],
  history:{posts:[],normal:null,predictions:[]},craft:{best:[],weakest:[]},
};

describe("opinion sources",()=>{
  it("a verified owner can use the matching reading and exact post ID",async()=>{
    const w=await world();
    expect(await w.snapshot()).toMatchObject({
      linked:{id:w.ownPostId,views:900},history:{posts:[{caption:secret}],predictions:[{confidence:"strong"}]},
      cached:{card},craft:{best:[{firstSecond:card.firstSecond}]},caption:[{url}],semantic:[{multiple:9}],
    });
  });
  it("losing the grant hides the post, craft, prediction, history and lookups together",async()=>{
    const w=await world();
    await w.t.run(ctx=>ctx.db.patch(w.conn,{status:"needs_reconnect"}));
    expect(await w.snapshot()).toEqual(hidden);
  });
  it("does not match a prefix of a longer TikTok ID to a scout win",async()=>{
    const w=await world();
    expect(await w.t.query(opinion.packForPostId,{creatorId:w.creatorId,postId:postId.slice(0,-1)})).toBeNull();
  });
});

async function conversation(input=link,mode:"own"|"link"="own") {
  const w=await world();
  const {t,creatorId}=w;
  const messageId=await t.run(ctx=>ctx.db.insert("messages",{
    creatorId,direction:"in",kind:"inbound",surface:"imessage",body:"thoughts? "+input.url,ts:NOW-10_000,
  }));
  const run=()=>t.action(opinion.run,{creatorId,messageId,link:input,mode});
  const out=async()=>await t.run(async ctx=>(await ctx.db.query("messages").collect()).filter(m=>m.direction==="out").map(m=>m.body));
  const predictions=async()=>await t.run(async ctx=>(await ctx.db.query("predictions").collect()).filter(p=>p.opinion.mode));
  return {...w,run,out,predictions,messageId};
}

describe("one creator asks for a read on a specific link",()=>{
  it("verifies metadata before reusing a private watch and queues one prediction with the answer",async()=>{
    const w=await conversation();
    expect((await w.run()).ok).toBe(true);
    expect(await w.out()).toEqual([expect.stringMatching(/spoon/i)]);
    expect(stubs.read).toHaveBeenCalledTimes(1);
    expect(stubs.fetchMedia).not.toHaveBeenCalled();
    expect(stubs.investigate.mock.calls[0][1].user).toContain(secret);
    expect(await w.predictions()).toMatchObject([{subject:{ownPostId:w.ownPostId,url}}]);
    await w.run();
    expect(await w.out()).toHaveLength(1);
    expect(await w.predictions()).toHaveLength(1);
  });

  it.each([
    ["new author",{authorHandle:"tt_other"}],["restricted",{visibility:"restricted"}],["wrong ID",{postId:postId+"1"}],
    ["changed permalink",{url:url.replace("tt_ella","tt_other")}],["invalid permalink",{url:"https://other.invalid/"}],
  ] as const)("a previously watched file provides no insight after a %s",async(_,change)=>{
    const w=await conversation();
    stubs.read.mockResolvedValue({value:{...info,...change},key:"local",fetchedAt:NOW});
    await w.run();
    expect(stubs.fetchMedia).not.toHaveBeenCalled();
    expect(stubs.investigate).not.toHaveBeenCalled();
    expect(await w.predictions()).toEqual([]);
    expect(await w.out()).toEqual([expect.stringMatching(/couldn.*open/i)]);
  });

  it("does not use the creator's own path on another author's link with the same ID",async()=>{
    const w=await conversation({...link,handle:"other",url:url.replace("tt_ella","other")});
    await w.run();
    expect(stubs.read).not.toHaveBeenCalled();
    expect(stubs.investigate).not.toHaveBeenCalled();
    expect(await w.predictions()).toEqual([]);
  });

  it("can still compare a matching public post absent from the catalogue",async()=>{
    const w=await conversation();
    await w.t.run(ctx=>ctx.db.delete(w.ownPostId));
    await w.run();
    const prompt=stubs.investigate.mock.calls[0][1].user;
    expect(JSON.parse(prompt.slice(prompt.indexOf("{")))).toMatchObject({publicSnapshot:{views:800},ownPost:null});
    expect(prompt).not.toContain(secret);
    expect(await w.predictions()).toEqual([]);
    expect(await w.out()).toHaveLength(1);
  });
});

describe("revalidation after account changes",()=>{
  it.each(["changed handle","removed","deleting","another grant","orphaned report","unverified","cleanup","stale report","invalid URL","future read"] as const)(
    "withholds the row and late watch writes on %s",async state=>{
      const w=await world();
      const revision=(await w.t.query(watch.postById,w.ids))!.revision;
      await w.t.run(async ctx=>{
        switch (state) {
          case "changed handle": await ctx.db.patch(w.creatorId,{handles:{tiktok:"changed"}}); break;
          case "removed": await ctx.db.patch(w.conn,{zernioRemovedPosts:[{postId,at:NOW}]}); break;
          case "deleting": await ctx.db.patch(w.creatorId,{plan:{status:"deleting",founding:false}}); break;
          case "another grant": await ctx.db.patch(w.conn,{zernioAccountId:"B",zernioAccounts:[{...account,accountId:"B"}]}); break;
          case "orphaned report": await ctx.db.patch(w.ownPostId,{connected:{...report,accountId:undefined}}); break;
          case "unverified": await ctx.db.patch(w.creatorId,{ownership:"unverified"}); break;
          case "cleanup": await ctx.db.patch(w.conn,{zernioCleanupPending:true}); break;
          case "stale report": await ctx.db.patch(w.ownPostId,{connected:{...report,asOf:NOW-2*DAY-1}}); break;
          case "invalid URL": await ctx.db.patch(w.ownPostId,{url:url+"7"}); break;
          case "future read": await ctx.db.patch(w.ownPostId,{metricsAsOf:NOW+1}); break;
        }
      });
      expect(await w.snapshot()).toEqual(hidden);
      expect(await w.t.mutation(watch.storeRead,{...w.ids,revision,card,depth:"watch",model:"synthetic"})).toBeNull();
      await w.t.run(ctx=>ctx.db.delete(w.watchId));
      expect(await w.t.query(watch.sampledPosts,{creatorId:w.creatorId})).toEqual([]);
    });

  it("keeps a public observation while stripping stale private reach from both tool paths",async()=>{
    const w=await world();
    await w.t.run(async ctx=>{
      await ctx.db.patch(w.ownPostId,{source:"scrape"});
      await ctx.db.patch(w.conn,{status:"needs_reconnect"});
    });
    expect(await w.snapshot()).toMatchObject({
      linked:{id:w.ownPostId,views:900},caption:[{multiple:2}],semantic:[{multiple:2}],cached:{card},
    });
    await w.t.run(ctx=>ctx.db.patch(w.creatorId,{handles:{tiktok:"a_new_account"}}));
    expect(await w.snapshot()).toEqual(hidden);
  });

  it("does not let an unrelated or missing watch card describe the opening",async()=>{
    const w=await world();
    await w.t.run(ctx=>ctx.db.patch(w.watchId,{card:{...card,postId:"456"}}));
    expect(await w.snapshot()).toMatchObject({cached:null,reads:[],craft:{best:[],weakest:[]}});
    const revision=(await w.t.query(watch.postById,w.ids))!.revision;
    expect(await w.t.mutation(watch.storeRead,{...w.ids,revision,card:{...card,platform:"instagram"},depth:"watch",model:"t"})).toBeNull();
    expect(await w.t.mutation(watch.storeRead,{...w.ids,revision,card,depth:"watch",model:"t"})).toBe(w.watchId);
    expect(await w.t.query(watch.priorWatch,w.ids)).toMatchObject({card});
  });

  it("cannot use a row ID from a different creator to read details, reuse a watch or write a prediction",async()=>{
    const w=await world();
    const creatorId=await w.t.run(ctx=>seedCreator(ctx,"second",{handles:{tiktok:account.username}}));
    const args={...w.ids,creatorId};
    expect(await w.t.query(opinion.packFor,args)).toBeNull();
    expect(await w.t.query(watch.priorWatch,args)).toBeNull();
    expect(await w.t.query(watch.postById,args)).toBeNull();
    expect(await w.t.query(tools.postsByIds,{creatorId,ids:[w.ownPostId]})).toEqual([]);
    expect(await w.t.mutation(opinion.writePrediction,{creatorId,produced,subject:{ownPostId:w.ownPostId,url},
      confidence:"solid",opinion:{mode:"own"}})).toBeNull();
  });

  it("compares against visible organic siblings and ignores a private normal from a previous account",async()=>{
    const w=await world();
    for (let i=0;i<15;i++) {
      const id=String(1110000+i);
      await w.add({postId:id,url:url.replace(postId,id),source:i<5?"scrape":"zernio",
        connected:i<5?undefined:{...report,accountId:"old"},createTime:NOW-(5+i)*DAY,
        metrics:{views:i<5?150:9000,likes:30,comments:0,shares:1}});
    }
    expect(await w.t.query(opinion.packFor,w.ids)).toMatchObject({facts:{againstNormal:{normal:150,basedOnPosts:6}}});
    expect(await w.t.query(opinion.packForPostId,w.scope)).toMatchObject({facts:{againstNormal:{normal:150,basedOnPosts:6}}});
    expect((await w.t.query(opinion.ownHistory,{creatorId:w.creatorId})).normal).toBe(150);
  });

  it("a duplicated ID cannot choose between conflicting records",async()=>{
    const w=await conversation();
    await w.add({caption:"second account"});
    expect(await w.t.query(opinion.ownPostByUrl,w.scope)).toBeNull();
    expect(await w.t.query(opinion.packForPostId,w.scope)).toBeNull();
    await w.run();
    expect(stubs.read).not.toHaveBeenCalled();
    expect(stubs.investigate).not.toHaveBeenCalled();
  });

  it("marks a promotion without treating it as organic performance",async()=>{
    const w=await conversation();
    await w.t.run(ctx=>ctx.db.patch(w.ownPostId,{promotedAt:NOW-10}));
    expect(await w.snapshot()).toMatchObject({history:hidden.history,linked:{promoted:true,multiple:null},
      pack:null,scout:null,craft:hidden.craft,semantic:[],caption:[]});
    await w.run();
    expect(await w.out()).toEqual([expect.stringMatching(/promoted/)]);
    expect(stubs.investigate).not.toHaveBeenCalled();
  });
});

describe("changes while the read is in flight",()=>{
  it("verifies a fresh metadata response again before sending the video for analysis",async()=>{
    const w=await conversation();
    await w.t.run(ctx=>ctx.db.delete(w.watchId));
    stubs.fetchMedia.mockResolvedValue({ok:false,reason:"media fetch 403"});
    stubs.read.mockResolvedValueOnce({value:info,fetchedAt:NOW-20000})
      .mockResolvedValueOnce({value:{...info,authorHandle:"other"},fetchedAt:NOW});
    await w.run();
    expect(stubs.read).toHaveBeenCalledTimes(2);
    expect(stubs.watchMedia).not.toHaveBeenCalled();
    expect(stubs.investigate).not.toHaveBeenCalled();
    expect(await w.predictions()).toEqual([]);
  });

  it.each(["disconnect","transfer","removed post","withdrawn","promoted","re-paired"] as const)(
    "does not queue the explanation or prediction after a %s during final critique",async change=>{
      const w=await conversation();
      stubs.critique.mockImplementationOnce(async()=>{
        await w.t.run(async ctx=>{
          switch(change) {
            case "disconnect": await ctx.db.patch(w.conn,{status:"disconnected"}); break;
            case "transfer": await ctx.db.patch(w.conn,{zernioGeneration:2}); break;
            case "removed post": await ctx.db.patch(w.conn,{zernioRemovedPosts:[{postId,at:NOW}]}); break;
            case "withdrawn": await ctx.db.patch(w.messageId,{withdrawnAt:NOW}); break;
            case "promoted": await ctx.db.patch(w.ownPostId,{promotedAt:NOW}); break;
            case "re-paired": await ctx.db.patch(w.creatorId,{contactEpoch:3}); break;
          }
        });
        return pass;
      });
      await w.run();
      expect(stubs.critique).toHaveBeenCalledTimes(1);
      expect(await w.out()).toEqual([]);
      expect(await w.predictions()).toEqual([]);
    });

  it("records no new watch when provider metadata now belongs to another author",async()=>{
    const w=await conversation();
    await w.t.run(ctx=>ctx.db.delete(w.watchId));
    vi.stubEnv("GOOGLE_API_KEY","local");
    stubs.read.mockResolvedValue({value:{...info,authorHandle:"different"},fetchedAt:NOW});
    expect(await w.t.action(watch.watchPost,w.ids)).toMatchObject({watched:false});
    expect(stubs.fetchMedia).not.toHaveBeenCalled();
    expect(stubs.watchMedia).not.toHaveBeenCalled();
    expect(await w.t.query(watch.priorWatch,w.ids)).toBeNull();
  });
});

const downloaded={ok:true,bytes:new Uint8Array([1,2]).buffer,mimeType:"video/mp4"};
const watched={ok:true,text:JSON.stringify({firstSecond:"The pan swings into view."}),
  usage:{costUsd:0,promptTokens:2,outputTokens:2}};

describe("the public fallback stays separate from owner observations",()=>{
  it("can still read a reference from a different creator after disconnect without their private watch",async()=>{
    const other={...link,handle:"other",url:url.replace("tt_ella","other")};
    const w=await conversation(other,"link");
    await w.t.run(ctx=>ctx.db.patch(w.conn,{status:"needs_reconnect"}));
    stubs.read.mockResolvedValue({value:{...info,authorHandle:"other",url:other.url},key:"local",fetchedAt:NOW});
    stubs.fetchMedia.mockResolvedValue(downloaded);
    stubs.watchMedia.mockResolvedValue(watched);
    await w.run();
    const prompt=stubs.investigate.mock.calls[0][1].user;
    expect(prompt).not.toContain(secret);
    expect(JSON.parse(prompt.slice(prompt.indexOf("{")))).toMatchObject({
      what:"a link they sent",ownPost:null,card:{firstSecond:"The pan swings into view."},
    });
    expect((await w.predictions())[0].subject).toEqual({url:other.url});
    expect(await w.t.query(watch.priorWatch,w.ids)).toBeNull();
    expect(await w.t.run(ctx=>ctx.db.query("ownPostReads").collect())).toHaveLength(1);
  });

  it.each([NOW-15*60_000,NOW+1])("withholds a prior observation with stale or future public metadata at %s",async fetchedAt=>{
    const w=await conversation();
    stubs.read.mockResolvedValue({value:info,key:"local",fetchedAt});
    await w.run();
    expect(stubs.investigate).not.toHaveBeenCalled();
    expect(stubs.watchMedia).not.toHaveBeenCalled();
    expect(await w.predictions()).toEqual([]);
  });

  it("a public count alone never authorizes describing frames from a previous watch",async()=>{
    const w=await conversation();
    stubs.read.mockResolvedValue({value:{...info,videoUrl:null},key:"local",fetchedAt:NOW});
    await w.run();
    const prompt=stubs.investigate.mock.calls[0][1].user;
    expect(JSON.parse(prompt.slice(prompt.indexOf("{")))).toMatchObject({
      publicSnapshot:{views:800},card:{unavailable:expect.stringMatching(/no playable/i)},
    });
    expect(prompt).not.toContain(card.firstSecond);
    expect(stubs.fetchMedia).not.toHaveBeenCalled();
    expect(await w.predictions()).toEqual([]);
  });

  it.each(["opinion","watch"] as const)("stops %s before analysis if access is lost while the video downloads",async path=>{
    const w=await conversation();
    await w.t.run(ctx=>ctx.db.delete(w.watchId));
    vi.stubEnv("GOOGLE_API_KEY","local");
    stubs.fetchMedia.mockImplementationOnce(async()=>{
      await w.t.run(ctx=>ctx.db.patch(w.conn,{status:"needs_reconnect"}));
      return downloaded;
    });
    if(path==="opinion") await w.run();
    else await w.t.action(watch.watchPost,w.ids);
    expect(stubs.fetchMedia).toHaveBeenCalledOnce();
    expect(stubs.watchMedia).not.toHaveBeenCalled();
    expect(await w.predictions()).toEqual([]);
    expect(await w.out()).toEqual([]);
    expect(await w.t.run(ctx=>ctx.db.query("ownPostReads").collect())).toHaveLength(0);
  });

  it.each(["opinion","watch"] as const)("stops %s storing a late observation after deletion during the model call",async path=>{
    const w=await conversation();
    await w.t.run(ctx=>ctx.db.delete(w.watchId));
    vi.stubEnv("GOOGLE_API_KEY","local");
    stubs.fetchMedia.mockResolvedValue(downloaded);
    stubs.watchMedia.mockImplementationOnce(async()=>{
      await w.t.run(ctx=>ctx.db.patch(w.conn,{zernioRemovedPosts:[{postId,at:NOW}]}));
      return watched;
    });
    if(path==="opinion") await w.run();
    else await w.t.action(watch.watchPost,w.ids);
    expect(stubs.watchMedia).toHaveBeenCalledOnce();
    expect(stubs.investigate).not.toHaveBeenCalled();
    expect(await w.predictions()).toEqual([]);
    expect(await w.out()).toEqual([]);
    expect(await w.t.run(ctx=>ctx.db.query("ownPostReads").collect())).toHaveLength(0);
  });
});

describe("a grant replaced while the old video is being processed",()=>{
  it.each(["generation","account"] as const)("discards a charged watch after a change of %s even when the replacement is valid",async change=>{
    const w=await world();
    await w.t.run(ctx=>ctx.db.delete(w.watchId));
    vi.stubEnv("GOOGLE_API_KEY","local");
    stubs.fetchMedia.mockResolvedValue(downloaded);
    stubs.watchMedia.mockImplementationOnce(async()=>{
      await w.t.run(async ctx=>{
        if(change==="generation") await ctx.db.patch(w.conn,{zernioGeneration:2});
        else {
          await ctx.db.patch(w.conn,{zernioGeneration:2,zernioAccountId:"B",zernioAccounts:[{...account,accountId:"B"}]});
          await ctx.db.patch(w.ownPostId,{connected:{...report,accountId:"B"}});
        }
      });
      return watched;
    });
    expect(await w.t.action(watch.watchPost,w.ids)).toMatchObject({watched:false});
    expect(stubs.watchMedia).toHaveBeenCalledOnce();
    expect(await w.t.query(watch.postById,w.ids)).toBeTruthy();
    expect(await w.t.run(ctx=>ctx.db.query("ownPostReads").collect())).toEqual([]);
    // A later job for the new account can still make and reuse its own observation.
    stubs.watchMedia.mockResolvedValue(watched);
    expect(await w.t.action(watch.watchPost,w.ids)).toMatchObject({watched:true});
    expect(await w.t.action(watch.watchPost,w.ids)).toMatchObject({watched:true,costUsd:0});
    expect(stubs.watchMedia).toHaveBeenCalledTimes(2);
    expect(await w.t.query(watch.priorWatch,w.ids)).toMatchObject({card:{firstSecond:"The pan swings into view."}});
  });

  it("keeps the first private watch made from Messages for an unchanged owner",async()=>{
    const w=await conversation();
    await w.t.run(ctx=>ctx.db.delete(w.watchId));
    vi.stubEnv("GOOGLE_API_KEY","local");
    stubs.fetchMedia.mockResolvedValue(downloaded);
    stubs.watchMedia.mockResolvedValue(watched);
    await w.run();
    expect(await w.t.query(watch.priorWatch,w.ids)).toMatchObject({card:{firstSecond:"The pan swings into view."}});
    await w.run();
    expect(stubs.watchMedia).toHaveBeenCalledOnce();
    expect(await w.out()).toHaveLength(1);
    expect(await w.predictions()).toHaveLength(1);
  });
});

describe("a delayed onboarding read",()=>{
  it.each([{fetchedAt:NOW-15*60_000},{fetchedAt:NOW+1},{simulated:true}])(
    "never submits media based on stale, future or simulated metadata %o",async patch=>{
      const w=await world();
      await w.t.run(ctx=>ctx.db.delete(w.watchId));
      vi.stubEnv("GOOGLE_API_KEY","local");
      stubs.read.mockResolvedValue({value:info,fetchedAt:NOW,key:"local",...patch});
      expect(await w.t.action(watch.watchPost,w.ids)).toMatchObject({watched:false});
      expect(stubs.fetchMedia).not.toHaveBeenCalled();
      expect(stubs.watchMedia).not.toHaveBeenCalled();
      expect(await w.t.run(ctx=>ctx.db.query("ownPostReads").collect())).toEqual([]);
    });
});
