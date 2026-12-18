import { convexTest } from "convex-test";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import schema from "../../schema";
import { api,internal } from "../../_generated/api";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { filmingRequest } from "../preferences";
import { buildPrefix } from "../../agent/context";
import { possible } from "../../agent/filmable";

const now=Date.UTC(2026,11,16,12);
async function setup() {
  const t=convexTest(schema,modules);
  const {me,other,m,foreign}=await t.run(async ctx=>{
    const me=await seedCreator(ctx,"x",{dossier:{persona:{summary:"racing downtown"}},taste:{text:"racing downtown",updatedAt:now,eventsSeen:1,version:1}});
    const other=await seedCreator(ctx,"y");
    const m=await ctx.db.insert("messages",{creatorId:me,body:"I only film my hands",kind:"inbound",surface:"imessage",ts:now,direction:"in"});
    const foreign=await ctx.db.insert("personalRecords",{creatorId:other,text:"racing downtown",kind:"goal",at:now,key:"private",
      active:true,sourcePostIds:[],sourceNoteIds:[],sourceMessageIds:[]});
    return {me,other,m,foreign};
  });
  return {t,me,other,m,foreign,app:t.withIdentity({subject:"u_x"})};
}
beforeEach(()=>vi.useFakeTimers({now}));
afterEach(()=>{vi.clearAllTimers();vi.useRealTimers()});

describe("filming defaults",()=>{
  it("requires an explicit, durable request",()=>{
    expect(filmingRequest("I only film my hands!")).toEqual({camera:"hands"});
    expect(filmingRequest("from now on, use voiceover only")).toEqual({camera:"voice"});
    expect(filmingRequest("I’m fine talking to camera from now on.")).toEqual({camera:"face"});
    expect(filmingRequest("limit my shoots to 10 minutes")).toEqual({minutes:10});
    expect(filmingRequest("clear my filming preferences")).toEqual({reset:true});
    for(const text of ["hands only for today","I usually have 10 minutes","I only have 10 minutes today",
      "I never said I only film my hands", "If I only film my hands?", "I only film my hands and sometimes my face",
      "voiceover for this one","from now on I might be ok with talking to camera","I only do voiceovers?",
      "I want to reset my filming preferences?","a friend said ‘I only film my hands’"])
      expect(filmingRequest(text)).toBeNull();
  });
  it("persists a real message once and never overwrites newer app preferences on replay", async()=>{
    const {t,me,m,app,other}=await setup();
    const change=(creatorId=me)=>t.mutation(internal.core.preferences.fromMessage,{creatorId,messageId:m});
    expect((await change(other)).ok).toBe(false);
    expect((await change()).ok).toBe(true);
    const read=()=>app.query(api.core.preferences.creative,{});
    const first=(await read())!;
    expect(first).toMatchObject({camera:"hands",revision:now});
    const c=(await t.run(ctx=>ctx.db.get(me)))!;
    expect(buildPrefix({creator:c,directives:[],skill:""})).toMatch(/No face or talking/);
    expect((await app.mutation(api.core.preferences.setFilming,{minutes:10,revision:first.revision})).ok).toBe(true);
    expect((await change()).ok).toBe(false);
    const second=(await read())!;
    expect(second.camera).toBeUndefined();
    expect(second.minutes).toBe(10);
    expect(second.revision).toBeGreaterThan(first.revision);
    expect((await app.mutation(api.core.preferences.setFilming,{revision:second.revision})).ok).toBe(true);
    expect((await app.mutation(api.core.preferences.setFilming,{revision:first.revision,minutes:60})).ok).toBe(false);
    expect((await read())?.minutes).toBeUndefined();
    const gathered=await t.query(internal.agent.context.gather,{creatorId:me});
    expect(gathered?.recent).toEqual([]);
    expect(await t.query(api.core.preferences.creative,{})).toBeNull();
    expect((await t.mutation(api.core.preferences.setFilming,{revision:0})).ok).toBe(false);
  });
  it("applies time and camera independently",()=>{
    const shoot={camera:"face" as const,minutes:30 as const,atHome:true,first:"Open the box",next:"Look at the lens",payoff:"Show the lid",skip:"Skip the music"};
    expect(possible(shoot,{updatedAt:1,minutes:30})).toBe(true);
    expect(possible(shoot,{updatedAt:1,minutes:10})).toBe(false);
    expect(possible(shoot,{updatedAt:1,camera:"voice"})).toBe(false);
  });
  it("will not learn a stale text or a one-off exception after a session change",async()=>{
    const {t,me,m}=await setup();
    await t.run(ctx=>ctx.db.patch(me,{contactEpoch:2}));
    expect((await t.mutation(internal.core.preferences.fromMessage,{creatorId:me,messageId:m})).ok).toBe(false);
    await t.run(ctx=>ctx.db.patch(m,{body:"Just for today, video with no face",contactEpoch:2}));
    expect(await t.action(internal.agent.remember.afterTurn,{creatorId:me,messageId:m})).toEqual({note:false,rule:false});
  });
});

describe("forget and correct",()=>{
  it("revokes the source, descendants, quotes and profile even with no background worker",async()=>{
    const {t,app,me,foreign}=await setup();
    const noteId=await t.run(async ctx=>{
      const source=await ctx.db.insert("messages",{creatorId:me,direction:"in",surface:"imessage",body:"racing downtown",ts:now});
      await ctx.db.patch(me,{notes:[{id:"goal",kind:"life",at:now,text:"racing downtown",sourceMessageId:source},
        {id:"expired",kind:"fact",text:"at the cafe",at:1,expiresHint:2}]});
      await ctx.db.insert("directives",{creatorId:me,kind:"rule",active:true,verbatim:"racing downtown",source:"chat",sourceMessageId:source,createdAt:now});
      await ctx.db.insert("personalRecords",{creatorId:me,text:"racing downtown",kind:"goal",at:now,key:"goal",
        active:true,sourcePostIds:[],sourceNoteIds:[],sourceMessageIds:[source]});
      await ctx.db.insert("userActions",{creatorId:me,summary:"racing downtown",kind:"correction.add",source:"app",at:now});
      return source;
    });
    const read=()=>app.query(api.core.preferences.creative,{});
    expect((await read())?.entries.map(e=>e.kind).sort()).toEqual(["note","record","rule"]);
    const del=api.core.preferences.removeMemory;
    expect((await app.mutation(del,{kind:"record",id:foreign,at:now})).ok).toBe(false);
    expect((await app.mutation(del,{kind:"note",id:"goal",at:1})).ok).toBe(false);
    expect((await app.mutation(del,{kind:"note",id:"goal",at:now})).ok).toBe(true);
    expect((await read())?.entries).toEqual([]);
    expect((await t.run(ctx=>ctx.db.get(foreign)))?.active).toBe(true);
    expect(await t.query(internal.agent.context.gather,{creatorId:me,messageId:noteId})).toBeNull();
    const g=(await t.query(internal.agent.context.gather,{creatorId:me}))!;
    expect(buildPrefix({...g,skill:""})+JSON.stringify(g.recent)).not.toContain("racing downtown");
    expect(JSON.stringify(await app.query(api.ui.settings,{}))).not.toContain("racing downtown");
    expect((await app.mutation(del,{kind:"note",id:"goal",at:now})).ok).toBe(false);
  });
  it("deduplicates a correction, removes even a short instruction, and fences a stale writer",async()=>{
    const {app,t,me}=await setup();
    for(let i=0;i<2;i++) expect((await app.mutation(api.ui.correct,{text:"No hats"})).ok).toBe(true);
    const r=(await app.query(api.core.preferences.creative,{}))!.entries;
    expect(r).toHaveLength(1);
    expect(r[0].source).toBe("stated");
    const {kind,id,at}=r[0];
    expect((await app.mutation(api.core.preferences.removeMemory,{kind,id,at})).ok).toBe(true);
    expect((await t.mutation(internal.onboarding.ingest.writeDossier,{creatorId:me,mode:"thin",epoch:1,dossier:{old:true}})).stored).toBe(false);
    expect((await app.query(api.core.preferences.creative,{}))?.entries).toEqual([]);
  });
});

describe("search origin",()=>{
  it("needs an explicit setting, not a mention of a country or a one-off idea",async()=>{
    const {searchRequest}=await import("../preferences");
    expect(searchRequest("Please use the UK for my topic searches.")).toBe("GB");
    expect(searchRequest("Use Canada for my topic searches")).toBe("CA");
    expect(searchRequest("Set my TikTok search region to France")).toBe("FR");
    expect(searchRequest("Search TikTok from Australia from now on")).toBe("AU");
    expect(searchRequest("Reset my search region")).toBe("auto");
    for(const text of ["I'm visiting Canada", "Search TikTok from Canada", "Use the UK for this one", "Use NZ for my topic searches?",
       "my friend said to set my search country to NZ","show me videos from Japan","Use auto for my topic searches and send me clips"])
      expect(searchRequest(text)).toBeNull();
  });

  it("applies the same selection to live searches, the schedule and the app without resaving filming defaults",async()=>{
    const {t,me,app,other}=await setup();
    vi.stubEnv("SCRAPE_FIXTURES","spec");
    try {
      const query=()=>app.query(api.core.preferences.creative,{});
      const m=await t.run(ctx=>ctx.db.insert("messages",{creatorId:me,body:"use Canada for my topic searches",kind:"inbound",surface:"imessage",ts:now,direction:"in"}));
      const apply=(creatorId=me)=>t.mutation(internal.core.preferences.fromMessage,{creatorId,messageId:m});
      expect((await apply(other)).ok).toBe(false);
      expect((await apply()).ok).toBe(true);
      expect((await query())?.search).toMatchObject({choice:"CA",automatic:"US",revision:now});
      expect((await t.query(internal.core.schedule.rowFor,{creatorId:me}))?.discoveryRegion).toBe("CA");
      const params={keyword:"training",window:"this-week",sort:"most-liked"};
      const lookup=(creatorId:typeof me)=>t.action(internal.reads.read.read,{kind:"search.keyword",params,creatorId});
      expect((await lookup(me)).key).toContain('"region":"CA"');
      expect((await lookup(other)).key).toContain('"region":"US"');
      expect((await app.mutation(api.core.preferences.setSearch,{choice:"GB",revision:0})).ok).toBe(false);
      expect((await app.mutation(api.core.preferences.setSearch,{choice:"bad",revision:now})).ok).toBe(false);
      expect((await app.mutation(api.core.preferences.setSearch,{choice:"GB",revision:now})).ok).toBe(true);
      expect((await app.mutation(api.core.preferences.setFilming,{minutes:30,revision:0})).ok).toBe(true);
      const stale=await t.run(ctx=>ctx.db.insert("messages",{creatorId:me,body:"reset my search region",kind:"inbound",surface:"imessage",ts:now-2000,direction:"in"}));
      expect((await t.mutation(internal.core.preferences.fromMessage,{creatorId:me,messageId:stale})).ok).toBe(false);
      expect((await query())?.search.choice).toBe("GB");
      expect((await app.mutation(api.core.preferences.setSearch,{choice:"auto",revision:now+1})).ok).toBe(true);
      expect(await query()).toMatchObject({minutes:30,search:{choice:"auto",automatic:"US"}});
      expect((await lookup(me)).cached).toBe(true);
    } finally {vi.unstubAllEnvs()}
  });
});
