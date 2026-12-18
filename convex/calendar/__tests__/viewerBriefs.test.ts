import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "../../_generated/api";
import { callModel } from "../../core/llm";
import schema from "../../schema";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { WATCH_PROMPT } from "../../onboarding/watch";
import { openingLine, reviewed, withEvidence } from "../creatorBriefs";

vi.mock("../../core/llm", async original => ({ ...await original<typeof import("../../core/llm")>(), callModel:vi.fn() }));
const NOW = Date.UTC(2026,11,18,16), DAY = 86_400_000;
const briefs = internal.calendar.creatorBriefs;
const postId = "7247812311212094567";
const url = "https://www.tiktok.com/@tt_mira/video/" + postId;
const account = { accountId:"account-a", platform:"tiktok", username:"tt_mira", canFetchAnalytics:true, needsReconnect:false } as const;
const report = {
  accountId:account.accountId, asOf:NOW-60000, syncStatus:"synced", views:900, reach:621, likes:80, comments:4, shares:9,
  saves:null, impressions:null, clicks:null, follows:null, avgWatchMs:null, totalWatchMs:null, skipRatePct:null, durationSec:12,
};
const produced = { model:"synthetic", thresholdsVersion:"test", skillVersion:"test" };
const card = {
  depth:"watch", platform:"tiktok", postId, firstSecond:"Close-up of a ceramic teapot.",
  firstThree:"A palm covers the lens.", beats:[
    { atSec:5, what:"A match cut lines up the next lid." },
    { atSec:8, what:"A hand lifts the lid." },
    { atSec:100, what:"An impossible ending." },
  ],
  payoff:{present:true, visible:"The camera pulls back to reveal the teapot."},
  transcript:"a private script", them:{look:"private description"}, signature:"private signature",
};
const idea = {
  source:1, format:"reveal", hook:"Can you guess what I folded?", camera:"hands", minutes:10, atHome:true,
  first:"Frame the fold on your map up close.", next:"Unfold the map.", payoff:"Pull back to show the whole map.",
  skip:"The introduction.", why:"The tight framing keeps the answer hidden until you unfold it.",
} as const;
const link = { index:1, source:1, evidence:"pulls back to reveal", why:"Your teapot pullback hid the answer. Try it with the map." };
const respond = (body:unknown) => ({ok:true as const, content:JSON.stringify(body)});
function mockWriter(change?: () => Promise<unknown>) {
  vi.mocked(callModel).mockImplementation(async (_,req) => {
    if (req.purpose === "creator_brief") return respond({ideas:[idea]});
    if (req.purpose === "creator_brief_review") return respond({accepted:[1], risks:[{index:1,missing:[]}],
      repairs:[{index:1,patch:{next:"Open one fold at a time."}}]});
    if (req.purpose === "creator_brief_evidence") {
      await change?.();
      return respond({links:[link]});
    }
    throw Error("unexpected model call");
  });
}
beforeEach(() => {
  vi.useFakeTimers({now:NOW});
  vi.stubGlobal("fetch",vi.fn().mockRejectedValue(new Error("No external transport")));
  mockWriter();
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.resetAllMocks();
});

async function setup() {
  const t = convexTest({schema, modules, transactionLimits:true});
  const creatorId = await t.run(ctx => seedCreator(ctx,"mira",{
    beta:{slot:1,adultConfirmedAt:NOW-DAY,joinedAt:NOW-DAY}, ownership:"verified",
    plan:{status:"comped",founding:true}, niche:"paper craft", creativePrefs:{camera:"hands",minutes:10,updatedAt:42},
  }));
  const {conn,post,read} = await t.run(async ctx => {
    const conn = await ctx.db.insert("connections",{
      creatorId,provider:"zernio",status:"connected",zernioAccountId:account.accountId,zernioAccounts:[account],
      zernioGeneration:1,updatedAt:NOW-DAY,
    });
    const post = await ctx.db.insert("ownPosts",{
      creatorId,platform:"tiktok",source:"zernio",contentType:"video",postId,url:url+"?share=private",
      caption:"a private caption",hashtags:[],metrics:{views:900,likes:80,comments:4,shares:9},
      metricsAsOf:report.asOf,createTime:NOW-4*DAY,connected:report,durationSec:12,
    });
    const read = await ctx.db.insert("ownPostReads",{creatorId,ownPostId:post,depth:"watch",card,produced,createdAt:NOW-1000});
    await ctx.db.insert("directives",{creatorId,kind:"creative",active:true,verbatim:"Today I only have a paper map.",createdAt:NOW});
    return {conn,post,read};
  });
  const generate = (opening=true) => t.action(briefs.generate,{creatorId,opening,n:1});
  const saved = () => t.run(ctx=>ctx.db.query("ideas").collect());
  return {t,creatorId,conn,post,read,generate,saved};
}

describe("viewer-informed shoots", () => {
  it("requires the whole unsupported premise to leave opening words, quoted lines and instructions after repair", () => {
    const risky = {...idea,hook:"Which page has the ink stain?",first:"Open to the ink stain.",next:"Add text: “The ink stain gives it away.”"};
    const repair = (patch: Record<string,string>) => reviewed(JSON.stringify({
      risks:[{index:1,missing:["ink stain"]}], accepted:[1], repairs:[{index:1,patch}],
    }),[risky]);
    const hook = "Can you guess which page I picked?";
    expect(repair({skip:"The intro."})).toEqual([]);
    expect(repair({hook,first:idea.first})).toEqual([]);
    expect(repair({first:idea.first,next:idea.next})).toEqual([]);
    expect(repair({hook,first:idea.first,next:idea.next})).toMatchObject([{hook}]);
    expect(openingLine("I found a detail. Watch this.")).toBe(false);
    expect(openingLine("Does it look different when I turn it?")).toBe(true);
  });

  it("shows the writer the sequence before pitching, keeps props out and checks the repaired shots before citing",async () => {
    const {generate,post,saved} = await setup();
    expect(WATCH_PROMPT).toContain('"visible"');
    expect(await generate()).toMatchObject({seeded:1});
    const calls = vi.mocked(callModel).mock.calls.map(([,q]) => q);
    expect(calls.map(q=>q.purpose)).toEqual(["creator_brief","creator_brief_review","creator_brief_evidence"]);
    const [writer,review,credit] = calls.map(q=>String(q.messages[1].content));
    expect(writer).toMatch(/close-up.*covers.*match cut.*lifts.*pulls back.*reveal/i);
    expect(writer).toContain("paper map");
    expect(writer + review).not.toMatch(/teapot|ceramic|private|aboveUsual|account-a/i);
    expect(review).not.toContain("priorSequences");
    expect(credit).toContain("Open one fold at a time.");
    expect(credit).toContain("The camera pulls back to reveal the teapot.");
    expect(credit).not.toMatch(/private|impossible|account-a/);
    const [row] = await saved();
    expect(row).toMatchObject({rhymesWithOwnPostId:post,evidenceLinks:[url],fitWhy:link.why});
    expect(row.shotList).not.toContain("teapot");
    expect(row.shotList).toContain("Open one fold at a time.");
  });

  it.each(["photo","transcript","caption","read","disconnected","removed","ad","stale","wrong account","wrong handle","wrong card","foreign read","future"])(
    "uses an ordinary day-only idea without a fake callback for %s",async reason => {
      const {t,conn,post,read,generate,saved} = await setup();
      await t.run(async ctx => {
        switch(reason) {
          case "photo": return ctx.db.patch(post,{contentType:"photo"});
          case "transcript": return ctx.db.patch(read,{card:{transcript:"spoken words"}});
          case "caption": return ctx.db.patch(read,{card:{firstSecond:"a private caption"}});
          case "read": return ctx.db.patch(read,{depth:"read"});
          case "disconnected": return ctx.db.patch(conn,{status:"disconnected"});
          case "removed": return ctx.db.patch(conn,{zernioRemovedPosts:[{postId,at:NOW}]});
          case "ad": return ctx.db.patch(post,{hashtags:["ad"]});
          case "stale": return ctx.db.patch(post,{createTime:NOW-100*DAY});
          case "wrong account": return ctx.db.patch(post,{connected:{...report,accountId:"other"}});
          case "wrong handle": return ctx.db.patch(post,{url:url.replace("tt_mira","tt_else")});
          case "wrong card": return ctx.db.patch(read,{card:{...card,postId:"404"}});
          case "foreign read": return ctx.db.patch(read,{creatorId:await seedCreator(ctx,"else")});
          case "future": return ctx.db.patch(read,{createdAt:NOW+1});
        }
      });
      expect((await generate(false)).seeded).toBe(1);
      expect(vi.mocked(callModel)).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(vi.mocked(callModel).mock.calls.map(([,q])=>q.messages))).not.toMatch(/teapot|private caption|private script/);
      const [row] = await saved();
      expect(row).toMatchObject({fitWhy:idea.why,evidenceLinks:[],version:{evidencePostIds:[]}});
      expect(row.rhymesWithOwnPostId).toBeUndefined();
    });

  it.each(["disconnect","new grant","remove","promote","edit","pause","delete watch"])(
    "abandons stale work if the creator changes during review through %s",async change => {
      const {t,creatorId,post,read,conn,generate,saved} = await setup();
      mockWriter(() => t.run(ctx => {
        switch(change) {
          case "disconnect": return ctx.db.patch(conn,{status:"disconnected"});
          case "new grant": return ctx.db.patch(conn,{zernioGeneration:2});
          case "remove": return ctx.db.delete(post);
          case "promote": return ctx.db.patch(post,{promotedAt:NOW});
          case "edit": return ctx.db.patch(read,{card:{...card,firstSecond:"A different opening."}});
          case "pause": return ctx.db.patch(creatorId,{messagingPausedAt:NOW});
          default: return ctx.db.delete(read);
        }
      }));
      expect(await generate()).toEqual({seeded:0,reason:"creator changed"});
      expect(await saved()).toHaveLength(0);
    });

  it("rejects invented source quotes, caption-only claims, false causality and contradictory review outcomes", () => {
    const sources = [{source:1,caption:"a private caption",view:{opening:card.firstSecond,changes:[card.firstThree],ending:card.payoff.visible}}];
    for (const claim of [{source:2},{evidence:"a private caption"},{evidence:"teapot pours out"},{why:"This made people stay until the reveal."}])
      expect(withEvidence(JSON.stringify({links:[{...link,...claim}]}), [idea],sources)).toEqual([]);
    expect(withEvidence(JSON.stringify({links:[link],todayOnly:[1]}), [idea],sources)).toEqual([]);
    for (const why of ["I watched your old video about the teapot.", "Your teapot reveal used a jump cut.", "This kept people watching."])
      expect(withEvidence(JSON.stringify({links:[],todayOnly:[1]}), [{...idea,why}],sources)).toEqual([]);
    expect(withEvidence(JSON.stringify({links:[],todayOnly:[1]}), [idea],sources)).toEqual([{idea,reference:null}]);
  });
});
