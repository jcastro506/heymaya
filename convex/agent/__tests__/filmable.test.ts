import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../../schema";
import { api, internal } from "../../_generated/api";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { callModel } from "../../core/llm";
import { parseBriefs, possible, repeating, type Brief } from "../filmable";
import { inventedTime, openingLine, reviewed } from "../../calendar/creatorBriefs";
import { claimsUnsupportedAction, type CritiqueResult } from "../critic";
import { repairReply } from "../converse";
import { allowedTool } from "../investigate";
import { projectView } from "../../core/projects";
import { normalViews } from "../../core/normal";

vi.mock("../../core/llm", async orig => ({ ...(await orig<typeof import("../../core/llm")>()), callModel:vi.fn() }));
const hands = { camera:"hands", minutes:10, updatedAt:42 } as const;
const shoot = {
  camera:"hands", minutes:10, atHome:true,
  first:"Lay both scratched lenses on the towel.",
  next:"Wipe only the left one with your cloth.",
  payoff:"Hold both up to the same puzzle piece.",
  skip:"The unboxing.",
} as const;
const brief: Brief = { ...shoot, source:1, format:"comparison", hook:"Which lens would you keep?",
  why:"Your puzzle repair used a side-by-side reveal. Try the same trick on your glasses." };
const raw = (...ideas:unknown[]) => JSON.stringify({ideas});
const writer = (s:string) => ({ok:true, content:s}) as Awaited<ReturnType<typeof callModel>>;
const now = Date.UTC(2026,11,15,14);
const creator = { beta: {slot:1, joinedAt:now, adultConfirmedAt:now}, creativePrefs:hands, plan:{status:"comped", tier:"partner", founding:false}, dossier:{}, niche:"puzzles and repairs" };

async function setup() {
  const t = convexTest(schema, modules);
  const me = await t.run(ctx => seedCreator(ctx,"creative",creator));
  const other = await t.run(ctx => seedCreator(ctx,"other"));
  const insert = (owner:typeof me, i:number, promoted = false) => t.run(ctx => ctx.db.insert("ownPosts", {
    creatorId:owner, platform:"tiktok", postId:String(i), url:"https://www.tiktok.com/@tt_creative/video/" + i,
    createTime:now - (i+4)*86400000, contentType:"video", caption:i === 1 ? "Puzzle repair" : "Video " + i,
    hashtags:[], metrics:{views:i === 1 ? 600 : promoted ? 100000 : 120, shares:0, likes:1, comments:0},
    metricsAsOf:now, source:"scrape", ...(promoted ? {promotedAt:now} : {}),
  }));
  const id = await insert(me,1);
  for (let i=2; i<=5; i++) await insert(me,i);
  const promoted = await insert(me,6,true);
  const foreign = await insert(other,7);
  await t.run(ctx => ctx.db.insert("ownPostReads",{ creatorId:me, ownPostId:id, depth:"watch", card:{firstSecond:"Two puzzle pieces on a towel."},
    produced:{skillVersion:"test",model:"stub",thresholdsVersion:"test"}, createdAt: now }));
  return {t,me,id,other,promoted,foreign};
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.mocked(callModel).mockImplementation(async (_,req) => {
    if (req.purpose === "creator_brief") return writer(raw(brief));
    if (req.purpose === "creator_brief_evidence") return writer(JSON.stringify({links:[{index:1,source:1,evidence:"Puzzle repair",why:brief.why}]}));
    if (req.purpose === "creator_brief_review") return writer('{"accepted":[1]}');
    throw Error("unexpected model " + req.purpose);
  });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.resetAllMocks(); });

describe("a usable, credited shoot", () => {
  it("distinguishes a race distance from a claim about reach", () => {
    const running = { ...brief, first:"Show the last hill at 5k pace.", why:"Start at the 10K finish line." };
    expect(parseBriefs(raw(running),1,1,hands)).toEqual([running]);
    for (const why of ["5K views", "10k finish for 2k likes", "A 5k run guarantees growth", "You'll get 5K"])
      expect(parseBriefs(raw({...running,why}),1,1,hands),why).toEqual([]);
  });
  it("discards broken, repetitive, ungrounded and impractical proposals independently", () => {
    const bad = [null, false, {}, {source:1.1}, {source:0}, {source:12}, {first:brief.next},
      {minutes:30}, {camera:"voice"}, {camera:"face"}, {camera:"voice",first:"Talk to the camera"},
      {first:"Say this to your friends."}, {first:"Film at the mall."}, {first:"Start with your face."},
      {first:"Record a voice-over"}, {why:"You'll get 22K views"}, {why:"That trip was 2× your usual"},
      {why:"Source 5 shows a clever turn."}, {why:"Your video #2 has a clever turn."},
      {payoff:"Try a closeup like in [3]."}, {why:"Look at https://foo.example"}, {skip:123}];
    for (const x of bad.slice(3) as object[]) expect(parseBriefs(raw({...brief,...x}),1,2,hands),JSON.stringify(x)).toEqual([]);
    expect(parseBriefs(raw(...bad.slice(0,3),brief),1,1,hands)).toEqual([brief]);
    expect(parseBriefs(raw(brief,{...brief,hook:"Change your wristwatch",source:2},{...brief,hook:"Try the desk repair",format:"story"}),4,2,hands)).toEqual([brief]);
    expect(repeating(brief.hook, ["which lens would you keep today?"])).toBe(true);
    expect(possible({...shoot,camera:"voice"},{...hands,camera:"face"})).toBe(true);
    expect(inventedTime({...brief,hook:"After six months on shift"}, {caption:"Old shoes"})).toBe(true);
    expect(inventedTime({...brief,hook:"After six months on shift"}, {caption:"Six months of work"})).toBe(false);
    expect(openingLine("Hiding the missing button")).toBe(false);
    expect(openingLine(brief.hook)).toBe(true);
    expect(openingLine("Abro el cajón y no lo encuentro.")).toBe(true);
    expect(openingLine("Quiet Shelf Transformation")).toBe(false);
    expect(openingLine("Replace this with the right one.")).toBe(true);
    expect(openingLine("How to organize the shelf")).toBe(false);
    expect(reviewed('{"accepted":[1],"repairs":[{"index":1,"patch":{"hook":"Which pair will you pick?"}}]}',[brief])[0].hook).toBe("Which pair will you pick?");
    expect(reviewed('{"accepted":[1],"repairs":[{"index":1,"patch":{"camera":"face"}}]}',[brief])).toEqual([]);
    expect(reviewed("timeout",[brief])).toEqual([]);
    expect(reviewed('{"accepted":[0,2,"1"]}',[brief])).toEqual([]);
  });
  it("keeps old material out of the feasibility review and protects the source after editing", async () => {
    const {t,me,id} = await setup();
    await t.run(async ctx => {
      await ctx.db.insert("directives",{creatorId:me,kind:"creative",active:true,createdAt:now,verbatim:"I have lenses."});
      await ctx.db.insert("directives",{creatorId:me,kind:"creative",active:true,createdAt:now-2*86400000,verbatim:"I stay home."});
      await ctx.db.insert("messages",{creatorId:me,surface:"web",direction:"in",kind:"inbound",body:"yesterday I had a spare lens",ts:now-2*86400000,dedupeKey:"old"});
    });
    await t.action(internal.calendar.creatorBriefs.generate,{creatorId:me,opening:true,n:1,dryRun:true});
    const [,edit] = vi.mocked(callModel).mock.calls;
    const context = edit[1].messages[1].content;
    expect(context).toContain("I have lenses.");
    expect(context).not.toMatch(/puzzle repair|spare lens|two puzzle pieces/i);
    expect(JSON.parse(context).today.standingLimitsOnly).toEqual(["I stay home."]);
    expect(reviewed('{"accepted":[1],"repairs":[{"index":1,"patch":{"why":"An invented past."}}]}',[brief])).toEqual([]);
    await t.run(ctx=>ctx.db.patch(id,{caption:"An old advert #ad"}));
    expect((await t.query(internal.calendar.creatorBriefs.inputs,{creatorId:me})).sources.some(x=>x.id===id)).toBe(false);
  });
  it("makes one connected first read and one identical app brief even on retry",async () => {
    const {t,me,id} = await setup();
    const read = await t.action(internal.onboarding.firstRead.run,{creatorId:me});
    expect(read.ok).toBe(true);
    await t.action(internal.onboarding.firstRead.run,{creatorId:me});
    const rows = await t.run(ctx => ctx.db.query("messages").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].body).toContain(brief.hook);
    expect(rows[0].body).toContain(shoot.first);
    expect(rows[0].body).not.toMatch(/views|100000/i);
    const list = await t.withIdentity({subject:"u_creative"}).query(api.ui.ideas,{});
    expect(list).toHaveLength(1);
    if (!list) throw Error("missing list");
    expect(list[0]).toMatchObject({fitWhy:brief.why, effort:{minutes:10,camera:"hands",atHome:true},
      evidenceLinks:["https://www.tiktok.com/@tt_creative/video/1"]});
    expect(list[0].shotList?.split("\n")).toHaveLength(5);
    expect(list[0].shotList).toContain("You can skip the unboxing.");
    expect((await t.run(ctx => ctx.db.get(list[0].id)))?.rhymesWithOwnPostId).toBe(id);
    expect(vi.mocked(callModel)).toHaveBeenCalledTimes(3);
  });
  it("uses only available, unpromoted sources and never treats a caption as a watch",async () => {
    const {t,me,id,promoted,foreign} = await setup();
    const {sources} = await t.query(internal.calendar.creatorBriefs.inputs,{creatorId:me});
    expect(sources).toHaveLength(5);
    expect(sources[0]).toMatchObject({id,aboveUsual:true,watched:"Two puzzle pieces on a towel."});
    expect(sources[1]?.watched).toBeUndefined();
    const base = {creatorId:me,opening:true,model:"stub",prefsAt:42,dossierVersion:0,directiveIds:[],ideas:[brief]};
    for (const source of [foreign,promoted]) {
      expect((await t.mutation(internal.calendar.creatorBriefs.write,{...base,sources:[source]})).seeded).toBe(0);
    }
    expect((await t.mutation(internal.calendar.creatorBriefs.write,{...base,sources:[id],prefsAt:15})).seeded).toBe(0);
    const posts = await t.run(ctx => ctx.db.query("ownPosts").withIndex("by_creator",q=>q.eq("creatorId",me)).collect());
    expect(normalViews(posts,"tiktok",now)).toEqual({value:120,n:5});
    expect(normalViews(posts.filter(p=>p._id !== id),"tiktok",now)).toBeNull();
  });
  it("keeps the creator's chosen work ahead of a new idea and never saves a failed review", async () => {
    const {t,me} = await setup();
    vi.mocked(callModel).mockResolvedValueOnce(writer(raw(brief))).mockResolvedValueOnce(writer("incomplete"));
    const r = await t.action(internal.calendar.creatorBriefs.generate,{creatorId:me,opening:true,n:1});
    expect(r.seeded).toBe(0);
    expect(await t.run(ctx => ctx.db.query("ideas").collect())).toHaveLength(0);
    const app = t.withIdentity({subject:"u_creative"});
    expect((await app.mutation(api.ui.project,{title:"already filmed",stage:"editing"})).ok).toBe(true);
    const before = vi.mocked(callModel).mock.calls.length;
    expect((await t.action(internal.onboarding.firstRead.run,{creatorId:me})).reason).toBe("already has work");
    expect(vi.mocked(callModel)).toHaveBeenCalledTimes(before);
  });
  it("saves chat shots, respects ownership and preserves arrays from moment ideas", async () => {
    const {t,me,other} = await setup();
    const {messageId} = await t.mutation(internal.core.messages.recordInbound,{creatorId:me,surface:"web",body:"what can i make?"});
    const args = { creatorId:me, hook:brief.hook, why:brief.why, messageId };
    expect((await t.mutation(internal.agent.moment.writeChatIdea,args)).ok).toBe(false);
    expect((await t.mutation(internal.agent.moment.writeChatIdea,{...args,shoot,creatorId:other})).ok).toBe(false);
    const first = await t.mutation(internal.agent.moment.writeChatIdea,{...args,shoot});
    expect(first.id).toBeDefined();
    const repeat = await t.mutation(internal.agent.moment.writeChatIdea,{...args,shoot});
    expect(repeat.id).toBe(first.id);
    const idea = await t.run(ctx=>ctx.db.get(first.id!));
    expect(idea?.shotList).toContain(shoot.payoff);
    expect(projectView({...idea!,version:{shotList:["Before","After",42]}}).shotList).toBe("Before\nAfter");
  });
});

describe("conversation safety", () => {
  it("keeps advice distinct from an app save, including on a failed retry", () => {
    const trace = [{tool:"idea_add",ok:false},{tool:"creative_preferences",ok:true},{tool:"idea_add",ok:false}];
    expect(claimsUnsupportedAction("Film that last hill at 5k pace. I couldn't save it.",trace)).toBe(false);
    for (const line of ["It's in your ideas.", "I put it in Ideas.", "I saved that to your ideas."]) {
      expect(claimsUnsupportedAction(line,trace),line).toBe(true);
      expect(claimsUnsupportedAction(line,[...trace,{tool:"idea_add",ok:true}]),line).toBe(false);
    }
  });
  const fail:CritiqueResult = {pass:false, problems:["false_action"],note:"not booked"};
  const ok:CritiqueResult = {pass:true,problems:[],note:""};
  it("a successful unrelated tool does not prove a booking, save or pitch", () => {
    expect(claimsUnsupportedAction("done, booked thursday",[{tool:"idea_add",ok:true}])).toBe(true);
    expect(claimsUnsupportedAction("i sent your pitch",[{tool:"partnership_draft",ok:true}])).toBe(true);
    expect(claimsUnsupportedAction("i saved it",[{tool:"block_add",ok:true}])).toBe(true);
    expect(claimsUnsupportedAction("i saved it",[{tool:"idea_add",ok:true}])).toBe(false);
    for (const kind of ["finish","explain_post","opinion","routine","scout","weekly_review"]) {
      for(const name of ["idea_plan","project_update","growth_plan","pause_texts","media_kit_link","partnership_draft"])
        expect(allowedTool(name,kind,true)).toBe(false);
      expect(allowedTool("own_comments",kind,false)).toBe(true);
    }
  });
  it("rejects the known lie even when the repair fails or is unchecked",async () => {
    for (const result of [fail, {...ok,skipped:true}]) {
      const answer = await repairReply("booked",fail,async()=>result,async()=>"booked anyway");
      expect(answer.text).toMatch(/can’t confirm/);
    }
    expect((await repairReply("booked",fail,async()=>ok,async()=>"")).text).not.toContain("booked");
    const answer = await repairReply("booked",fail,async x=>x==="bad" ? fail : ok,async(_,__,last)=>last?"what time?":"bad");
    expect(answer).toMatchObject({text:"what time?",criticSkipped:false});
    expect((await repairReply("hey", {...fail,problems:["off_voice"]},async()=>fail,async()=>"booked")).text).toBe("hey");
  });
});
