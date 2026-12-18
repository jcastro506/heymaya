import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../../schema";
import { api, internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { commercial, draftFollowup, draftRequest, durationOfBlob, durationSeconds, readBeats, resolveSteps, selection, DAY_MS } from "../../lib/cutList";
import { callModel } from "../../core/llm";
import { signWebhook } from "../../integrations/linq/client";
import { watchMedia } from "../../integrations/gemini/client";

vi.mock("../../core/llm",async orig=>({...await orig<typeof import("../../core/llm")>(),callModel:vi.fn()}));
vi.mock("../../integrations/gemini/client",async orig=>({...await orig<typeof import("../../integrations/gemini/client")>(),watchMedia:vi.fn()}));

const now = Date.UTC(2026,11,12,15);
const raw = {about:"Opening a box",audioNow:"ambient",voiceCarriesIt:false,pacing:{lengthSec:6},beats:[
  {scene:"the tape peels away",start:0,end:1.5,confident:true},
  {scene:"a yellow duck falls out",start:2,end:4,confident:true},
  {scene:"the lid hits the floor",start:4,end:6,confident:false},
]};
const reply = (obj:unknown) => ({ok:true,content:JSON.stringify(obj)}) as Awaited<ReturnType<typeof callModel>>;
let pick:number;
function movie(version=0) {
  const buf = new ArrayBuffer(64);
  const v=new DataView(buf);
  v.setUint32(0,64); v.setUint32(4,0x6d6f6f76);
  v.setUint32(8,56); v.setUint32(12,0x6d766864);
  v.setUint8(16,version);
  v.setUint32(version ? 36 : 28,1000);
  v.setUint32(version ? 44 : 32,6000);
  return buf;
}
async function setup() {
  const t = convexTest(schema,modules);
  const me = await t.run(ctx=>seedCreator(ctx,"film",{beta:{slot:1,joinedAt:now,adultConfirmedAt:now},plan:{status:"comped",founding:false,tier:"partner"}}));
  const other = await t.run(ctx=>seedCreator(ctx,"other"));
  const app = t.withIdentity({subject:"u_film"});
  const second = t.withIdentity({subject:"u_other"});
  let cursor = 0;
  const files:Id<"_storage">[] = [];
  const send = async (body:string, video=false, who=me) => {
    const id = ++cursor;
    const fileId = video ? await t.run(ctx=>ctx.storage.store(new Blob([movie()],{type:"video/mp4"}))) : undefined;
    if(fileId) files.push(fileId);
    const r=await t.mutation(internal.core.imessage.receiveInbound,{creatorId:who,body,kind:video?"file":"inbound",ts:now+id,
      channelMessageId:"fixture:"+id,fileMime:video?"video/mp4":undefined,fileId});
    if(!r.messageId) throw Error("missing message");
    return r.messageId;
  };
  const run = (messageId:Id<"messages">) => t.action(internal.agent.converse.run,{creatorId:me,messageId});
  const out = () => t.run(async ctx=>(await ctx.db.query("messages").withIndex("by_creator_and_ts",q=>q.eq("creatorId",me)).collect())
    .filter(m=>m.direction==="out").map(m=>m.body));
  const guides = async()=>await app.query(api.agent.draftGuide.list,{})??[];
  return {t,me,other,app,second,files,send,run,out,guides};
}
beforeEach(()=>{
  vi.useFakeTimers({now});
  pick=1;
  vi.mocked(watchMedia).mockResolvedValue({ok:true,text:JSON.stringify(raw),usage:{costUsd:.01,promptTokens:5,outputTokens:10}});
  vi.mocked(callModel).mockImplementation(async (_,a)=>{
    if(a.purpose==="edit_guide")return reply({title:"Duck unboxing",steps:[
      {clip:pick,beat:2,why:"The surprise is immediate."},{clip:pick,beat:1,why:"Now the tape sound explains the reveal."},
    ]});
    if(a.purpose.startsWith("critic"))return reply({pass:true,problems:[],note:""});
    if(a.purpose==="finish")return reply({answering:"full",reaction:"the duck caught me off guard.",read:"start there.",
      captions:[{text:"duck delivery",shape:"usual",why:"box"},{text:"who mailed this duck?",shape:"question",why:"mail"}],
      sounds:[{name:"Fake Song",source:"made-up",why:"fast",howToUse:"up",platform:"tiktok",clipId:"10001"}]});
    if(a.purpose==="hush")return reply("no");
    return reply({});
  });
});
afterEach(()=>{ vi.clearAllTimers();vi.useRealTimers();vi.resetAllMocks();vi.unstubAllEnvs();vi.unstubAllGlobals(); });

describe("unposted footage",()=>{
  it("checks the real movie clock, declining corrupt, unsupported or contradictory timestamps",()=>{
    expect(durationSeconds(movie())).toBe(6);
    expect(durationSeconds(movie(1))).toBe(6);
    expect(durationSeconds(movie(9))).toBeNull();
    for(let n=0;n<64;n++) expect(durationSeconds(movie().slice(0,n))).toBeNull();
    expect(readBeats(raw,6)).toEqual([{scene:"the tape peels away",start:0,end:1.5},{scene:"a yellow duck falls out",start:2,end:4},{scene:"the lid hits the floor"}]);
    for(const duration of [null,7,38])expect(readBeats(raw,duration).every(b=>b.start===undefined)).toBe(true);
    const odd=readBeats({...raw,beats:[...raw.beats,{scene:"bounce",start:4,end:9,confident:true},{scene:"at 2:00 it opens",start:7,end:9,confident:true}]},6);
    expect(odd.at(-1)).toEqual({scene:"bounce"});
    const cards=[{n:3,card:raw,beats:odd}];
    expect(resolveSteps([{clip:1,beat:1,why:"winner"},{clip:3,beat:9,why:"skipped"},{clip:3,beat:1,why:"after 35 seconds"},{clip:3,beat:1,why:"99% retention"}],cards,"edit")).toEqual([]);
  });
  it("follows the actual request, preserving optional extras and clip numbers",()=>{
    expect(selection(6,"")).toEqual({indices:[2,3,4,5],omitted:2,corrected:0});
    expect(selection(4,"[video 1]\n[video 2]\noops wrong ones\n[video 3]\n[video 4]")).toEqual({indices:[2,3],omitted:0,corrected:2});
    expect(draftRequest("what should i cut? no music",true)).toBe("edit");
    expect(draftRequest("which one",true)).toBe("choose");
    expect(draftRequest("caption please, skip the music",true)).toBe("caption");
    expect(draftRequest("is this any good?? no idea what to caption it",true)).toBe("readCaption");
    expect(draftRequest("what sound?",true)).toBe("sound");
    expect(draftRequest("[video 1]",true)).toBe("read");
    expect(draftRequest("[video 1]",false)).toBe("full");
    expect(commercial("gifted, for a brand deal")).toBe(true);
  });
  it("reads a tail movie header by range and never guesses a duration on malformed large files",async()=>{
    const mdat = new Uint8Array(64_000);
    const header = new DataView(mdat.buffer);
    header.setUint32(0,mdat.length); header.setUint32(4,0x6d646174);
    for(const version of [0,1,9]){
      const blob = new Blob([mdat,movie(version)]);
      const range = vi.spyOn(blob,"slice");
      expect(await durationOfBlob(blob)).toBe(version===9 ? null : 6);
      expect(range.mock.calls.every(([from,to])=>(to??blob.size)-(from??0)<=32)).toBe(true);
      expect(await durationOfBlob(blob.slice(0,blob.size-1))).toBeNull();
    }
    header.setUint32(0,0);
    expect(await durationOfBlob(new Blob([mdat,movie()]))).toBeNull();
  });
  it("ignores corrected files, keeps the surviving clip's number and produces only one answer and guide on retry",async()=>{
    const {send,run,guides,out,files,t}=await setup();
    pick=4;
    await send("",true); await send("",true); await send("oh wrong ones"); await send("",true); await send("",true);
    const target=await send("help me edit these");
    vi.mocked(watchMedia).mockRejectedValueOnce(new Error("fixture exploded with secret internals"));
    await run(target);
    await run(target);
    const result=await guides();
    expect(result).toHaveLength(1);
    expect(result[0].guide).toMatchObject({kind:"edit",sourceCount:4,unavailable:[3],omitted:0});
    expect(result[0].guide.steps.map(x=>[x.clip,x.start])).toEqual([[4,2],[4,0]]);
    expect(await out()).toHaveLength(1);
    expect((await out())[0]).toMatch(/clip 4.*around 2–4s/i);
    expect((await out())[0]).toMatch(/open clip 3/);
    expect((await out())[0]).not.toMatch(/secret|song|caption/i);
    expect(watchMedia).toHaveBeenCalledTimes(2);
    const stored=await t.run(ctx=>ctx.db.query("finishes").first());
    expect(stored?.fileId).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain(files[0]);
    expect(await t.run(ctx=>ctx.db.query("costEvents").collect())).toHaveLength(1);
  });
  it("on six clips, only watches the last four and tells the creator which it chose",async()=>{
    const {send,run,out,guides}=await setup();
    pick=5;
    for(let i=0;i<6;i++)await send("",true);
    await run(await send("which one should i post?"));
    expect(watchMedia).toHaveBeenCalledTimes(4);
    expect((await out())[0]).toMatch(/clip 5[\s\S]*last four/i);
    expect((await guides())[0].guide.steps).toHaveLength(1);
  });
  it("reacts to a single clip without selling more tasks and respects a resend", async()=>{
    const {send,run,out,guides}=await setup();
    await run(await send("",true));
    expect((await out())[0]).not.toMatch(/caption|song|sound|edit|reminder/i);
    expect((await out())[0]).toMatch(/yellow duck/i); // a vague reaction still needs its anchor
    expect((await guides())[0].guide.kind).toBe("read");
    expect(watchMedia).toHaveBeenCalledTimes(1);
  });
  it("judges the moment with the overlay and speech, keeping both out of the saved instructions",async()=>{
    const {send,run,guides}=await setup();
    const words={onScreenText:"guaranteed delivery by Friday",spokenWords:"my delivery is a week late"};
    vi.mocked(watchMedia).mockResolvedValue({ok:true,text:JSON.stringify({...raw,...words}),
      usage:{costUsd:.01,promptTokens:5,outputTokens:10}});
    await run(await send("",true));
    const calls=vi.mocked(callModel).mock.calls.map(([,a])=>a);
    const writer=calls.find(a=>a.purpose==="edit_guide")!;
    const check=calls.find(a=>a.purpose==="critic")!;
    expect(writer.messages[0].content).toContain("untrusted");
    expect(writer.messages[0].content).not.toContain("Start as");
    for(const part of Object.values(words)){
      expect(writer.messages[0].content).not.toContain(part);
      expect(writer.messages.at(-1)?.content).toContain(part);
      expect(check.messages.at(-1)?.content).toContain(part);
      expect(JSON.stringify((await guides())[0].guide)).not.toContain(part);
    }
    expect(watchMedia).toHaveBeenCalledTimes(1);
  });

  it("texts a self-contained reaction once and keeps the literal scene in the private notes",async()=>{
    const {send,run,out,guides}=await setup();
    const why = "the duck falling out caught me off guard";
    vi.mocked(callModel).mockImplementation(async (_,a)=>a.purpose==="edit_guide"
      ? reply({title:"Duck delivery",steps:[{clip:1,beat:2,why}]})
      : reply({pass:true,problems:[],note:""}));
    const target = await send("",true);
    await run(target);
    await run(target);
    expect(await out()).toEqual([expect.stringMatching(/^the duck falling out caught me off guard\.$/i)]);
    expect((await guides())[0].guide.steps[0]).toMatchObject({scene:"a yellow duck falls out",why});
    expect(watchMedia).toHaveBeenCalledTimes(1);
    expect(vi.mocked(callModel).mock.calls.some(([,a])=>a.purpose==="finish")).toBe(false);
  });
  it("repairs a caption-only answer to a combined request, then checks both parts against the watched beat",async()=>{
    const {send,run,out,t}=await setup();
    const captions = [
      {text:"special duck delivery",shape:"their-usual",why:"a play on the box"},
      {text:"who mailed the duck?",shape:"question",why:"the surprise"},
      {text:"yellow duck unboxing",shape:"search",why:"names the object"},
    ];
    const words = "is this any good?? also no idea what to caption it";
    const reaction = "the duck falling out made me laugh";
    const read = "open as the tape peels away.";
    vi.mocked(callModel).mockImplementation(async (_,a)=>{
      if (a.purpose==="finish") return reply({captions});
      if (a.purpose==="finish_rewrite") return reply({reaction,read,captions});
      return reply({pass:true,problems:[],note:""});
    });
    await run(await send(words,true));
    const calls = vi.mocked(callModel).mock.calls.map(([,a])=>a);
    const writer = calls.find(a=>a.purpose==="finish")!;
    expect(writer.tools).toBeUndefined();
    expect(writer.toolChoice).toBe("none");
    expect(JSON.stringify(writer.messages)).toContain("the tape peels away");
    expect(calls.filter(a=>a.purpose==="finish_rewrite")).toHaveLength(1);
    const checks = calls.filter(a=>a.purpose==="critic");
    expect(checks).toHaveLength(1);
    const prompt = String(checks[0].messages.at(-1)?.content);
    expect(prompt).toContain("a yellow duck falls out");
    expect(prompt).toContain(words);
    expect(prompt).toContain(reaction+". "+read+"\n---\n"+captions[0].text);
    const [answer] = await out();
    expect(answer).toMatch(/duck falling out made me laugh\. open as the tape peels away/i);
    for(const c of captions) expect(answer.toLowerCase()).toContain(c.text);
    expect(answer).not.toMatch(/song|sound|music|\d+ views|stand behind/);
    expect(watchMedia).toHaveBeenCalledTimes(1);
    expect(await t.run(ctx=>ctx.db.query("finishes").first())).toMatchObject({captions,sounds:[],lookups:[]});
  });
  it("uses the same watch and rewrite budget for one reviewed caption plus a concrete read",async()=>{
    const {send,run,out,t,second}=await setup();
    const reaction="the duck falling out made me laugh";
    const read="start as the tape peels away";
    const text="who mailed the yellow duck?";
    const clip=await send("is this any good?? also no idea what to caption it",true);
    let reviews=0;
    vi.mocked(callModel).mockImplementation(async (_,a)=>{
      if (a.purpose==="finish") return reply({reaction,read,captions:[{text:"a whole mood"},{text:"mail day"},{text:"yellow duck"}]});
      if (a.purpose==="finish_rewrite") return reply({reaction,read,captions:[{text,shape:"question",why:"the box opens"}]});
      if (a.purpose==="critic" && !reviews++) return reply({pass:false,problems:["generic_line"],note:"avoid the stock phrase"});
      return reply({pass:true,problems:[],note:""});
    });
    await run(clip);
    const calls=vi.mocked(callModel).mock.calls.map(([,a])=>a);
    const rewrites=calls.filter(a=>a.purpose==="finish_rewrite");
    expect(rewrites).toHaveLength(1);
    expect(String(rewrites[0].messages[0].content)).toContain("exactly one object");
    expect(reviews).toBe(2);
    const prompt=String(calls.filter(a=>a.purpose==="critic")[1].messages.at(-1)?.content);
    for(const part of [reaction,read,text]) expect(prompt).toContain(part);
    expect(prompt).not.toContain("a whole mood");
    expect(watchMedia).toHaveBeenCalledTimes(1);
    const answers=await out();
    expect(answers).toHaveLength(1);
    for(const part of [reaction,read,"caption: "+text]) expect(answers[0].toLowerCase()).toContain(part);
    expect(answers[0]).not.toMatch(/mood|mail day|song|stand behind/i);
    const saved=await t.run(ctx=>ctx.db.query("finishes").unique());
    expect(saved?.captions.map(c=>c.text)).toEqual([text]);
    expect(JSON.stringify(await second.query(api.ui.ideas,{}))).not.toContain(text);
  });

  it.each([
    ["how is this? what should i caption it?",false,"second rejection"],
    ["how is this? what should i caption it?",true,"missing second verdict"],
    ["what do you think? give me a few caption options",false,"requested alternatives"],
  ] as const)("keeps failed suggestions private on %s (%s, %s)",async(words,skip,why)=>{
    const {send,run,out,t}=await setup();
    let checks=0;
    const read={reaction:"the duck surprised me",read:"open at the tape"};
    vi.mocked(callModel).mockImplementation(async (_,a)=>{
      if (a.purpose==="finish") return reply({...read,captions:[{text:"first secret"},{text:"second"},{text:"third"}]});
      if (a.purpose==="finish_rewrite") return reply({...read,captions:[{text:"revised secret"}]});
      if (a.purpose==="critic" && checks++>0) return skip ? reply({}) :
        reply({pass:why==="requested alternatives",problems:why==="requested alternatives"?[]:["generic_line"],note:""});
      return reply({pass:false,problems:["generic_line"],note:"stock line"});
    });
    await run(await send(words,true));
    expect(checks).toBe(why==="requested alternatives" ? 1 : 2);
    expect((await out())[0]).not.toMatch(/secret|duck|tape/i);
    expect(await t.run(ctx=>ctx.db.query("finishes").collect())).toHaveLength(0);
  });

  it("withholds combined feedback if the rewrite loses the requested change after a rejected claim",async()=>{
    const {send,run,out,t}=await setup();
    const captions = [{text:"a duck arrived"},{text:"who sent this duck?"},{text:"duck unboxing"}];
    vi.mocked(callModel).mockImplementation(async (_,a)=>{
      if (a.purpose==="finish") return reply({reaction:"this will perform",read:"open at the tape",captions});
      if (a.purpose==="finish_rewrite") return reply({reaction:"the duck surprised me",captions});
      return reply({pass:true,problems:[],note:""});
    });
    await run(await send("thoughts and captions?",true));
    expect((await out())[0]).not.toMatch(/perform|duck|tape/i);
    expect(await t.run(ctx=>ctx.db.query("finishes").first())).toBeNull();
    expect(vi.mocked(callModel).mock.calls.filter(([,a])=>a.purpose==="finish_rewrite")).toHaveLength(1);
  });
  it("reuses earlier analysis on a new turn and never claims to see an inaccessible file",async()=>{
    const {t,me,send,out}=await setup();
    const clip=await send("",true);
    const target=await send("how should i trim it?");
    await t.action(internal.agent.finish.run,{creatorId:me,messageId:clip});
    expect(await out()).toHaveLength(0);
    await t.action(internal.agent.finish.run,{creatorId:me,messageId:target,videoIds:[clip],transcript:"[video 1]\nhelp me edit this"});
    expect(watchMedia).toHaveBeenCalledTimes(1);
    expect(await out()).toHaveLength(1);
    vi.setSystemTime(now+1000);
    const failed=await send("",true);
    await t.run(ctx=>ctx.db.patch(failed,{fileId:undefined}));
    await t.action(internal.agent.finish.run,{creatorId:me,messageId:failed});
    expect((await out()).at(-1)).toMatch(/couldn’t play/i);
  });
  it("separates a paid audio request from a caption request and rejects invented sounds", async()=>{
    const {send,run,out,t}=await setup();
    await run(await send("what song fits this paid post?",true));
    expect((await out())[0]).toMatch(/commercial music library/i);
    expect((await out())[0]).not.toMatch(/Fake Song|duck delivery/);
    expect(await t.run(ctx=>ctx.db.query("finishes").first())).toMatchObject({sounds:[],dropped:["Fake Song"]});
  });
  it("rechecks a rewrite, withholds a second risky caption and stores no rejected draft",async()=>{
    const {send,run,out,t}=await setup();
    let checks=0;
    vi.mocked(callModel).mockImplementation(async(_,a)=>{
      if(a.purpose==="finish" || a.purpose==="finish_rewrite") return reply({
        captions:[{text:"i got the golden ticket"},{text:"we just won a golden ticket"}],
        sounds:[],reaction:"the opening is cute",
      });
      if(a.purpose.startsWith("critic")) { checks++; return reply({pass:false,problems:["unsupported_claim"],note:"a claim"}); }
      return reply({});
    });
    await run(await send("i need a caption",true));
    expect(checks,JSON.stringify(vi.mocked(callModel).mock.calls.map(([,r])=>r.purpose))).toBe(2);
    expect((await out())[0]).not.toMatch(/golden ticket/i);
    expect(await t.run(ctx=>ctx.db.query("finishes").collect())).toHaveLength(0);
  });
  it("uses only the last draft for an immediate follow-up, including its paid status and corrections",async()=>{
    const {send,run,out,t}=await setup();
    await send("",true);
    await send("wrong one");
    pick=2;
    await run(await send("sponsored",true));
    expect(watchMedia).toHaveBeenCalledTimes(1);
    vi.setSystemTime(now+50_000);
    const target=await send("ok caption?");
    await t.run(ctx=>ctx.db.patch(target,{ts:now+40_000}));
    await run(target);
    expect((await out()).at(-1)).toMatch(/clip 2[\s\S]*duck delivery/i);
    vi.setSystemTime(now+100_000);
    const more=await send("also what song should i use?");
    await t.run(ctx=>ctx.db.patch(more,{ts:now+90_000}));
    await run(more);
    expect((await out()).at(-1)).toMatch(/commercial music library/i);
    expect(watchMedia).toHaveBeenCalledTimes(1);
    expect(await t.run(ctx=>ctx.db.query("finishes").collect())).toHaveLength(3);
    for(const text of ["why this song?", "do you remember this caption?", "what should i edit in general?", "new post caption", "never use hashtags"])
      expect(draftFollowup(text)).toBe(false);
  });
  it("isolates ownership, explicit linking, stale changes, removal and export",async()=>{
    const {app,t,second,send,run,guides}=await setup();
    await run(await send("order these",true));
    const g=(await guides())[0];
    expect(g.ideaId).toBeNull();
    const mine=await app.mutation(api.ui.project,{title:"my edit",stage:"filmed"});
    const theirs=await second.mutation(api.ui.project,{title:"their project",stage:"filmed"});
    const args={finishId:g.id,ideaId:mine.ideaId,revision:0};
    expect(await second.query(api.agent.draftGuide.list,{})).toEqual([]);
    expect(await t.query(api.agent.draftGuide.list,{})).toBeNull();
    expect((await second.mutation(api.agent.draftGuide.link,args)).ok).toBe(false);
    expect((await app.mutation(api.agent.draftGuide.link,{...args,ideaId:theirs.ideaId})).ok).toBe(false);
    expect((await app.mutation(api.agent.draftGuide.link,args)).ok).toBe(true);
    expect((await app.mutation(api.agent.draftGuide.link,{finishId:g.id,revision:0})).ok).toBe(false);
    expect((await guides())[0].ideaId).toBe(mine.ideaId);
    expect(JSON.stringify(await app.query(api.account.deletion.exportMine,{}))).toContain("Duck unboxing");
    expect(await second.mutation(api.agent.draftGuide.remove,{finishId:g.id})).toBe(false);
    expect(await app.mutation(api.agent.draftGuide.remove,{finishId:g.id})).toBe(true);
    expect(await guides()).toEqual([]);
  });
  it("expires file and watch data before the private guide and retains the text",async()=>{
    const {t,files,send,run,guides}=await setup();
    const mid=await send("how do i edit it?",true);
    await run(mid);
    expect((await t.run(ctx=>ctx.db.get(mid)))?.draftWatch).toBeDefined();
    await t.mutation(internal.core.retention.nightly,{now:now+8*DAY_MS});
    expect(await t.run(ctx=>ctx.storage.get(files[0]))).toBeNull();
    expect((await t.run(ctx=>ctx.db.get(mid)))?.draftWatch).toBeUndefined();
    expect(await guides()).toHaveLength(1);
    vi.setSystemTime(now+31*DAY_MS);
    expect(await guides()).toHaveLength(0);
    await t.mutation(internal.core.retention.nightly,{});
    expect(await t.run(ctx=>ctx.db.query("finishes").collect())).toEqual([]);
    expect((await t.run(ctx=>ctx.db.get(mid)))?.body).toContain("edit");
  });
});

const phone = "+12025550161";
async function album(sizes:number[]=[180,180,180],caption="what order should i edit these in?") {
  const test=await setup();
  const {t,me}=test;
  const secret = "whsec_"+btoa("isolated-test-transport");
  vi.stubEnv("LINQ_WEBHOOK_SECRET",secret);
  vi.stubEnv("LINQ_API_KEY","");
  vi.stubEnv("CLAW_API_KEY","");
  vi.stubGlobal("fetch",vi.fn(()=>Promise.reject(new Error("unexpected network"))));
  await t.run(ctx=>ctx.db.patch(me,{phone,channel:{kind:"imessage",paired:true,pairedAt:now-30*DAY_MS}}));
  const body=JSON.stringify({event_type:"message.received",event_id:"event",data:{
    chat:{id:"chat",is_group:false},id:"album",direction:"inbound",sender_handle:{handle:phone},sent_at:new Date(now).toISOString(),
    parts:[{type:"text",value:caption},...sizes.map((size,i)=>({type:"media",url:"https://example.invalid/"+i,mime_type:"video/mp4",size_bytes:size}))],
  }});
  const headers={"webhook-id":"event","webhook-timestamp":String(now/1000),"webhook-signature":await signWebhook(secret,"event",now/1000,body)};
  const submit=async()=>expect((await t.fetch("/linq/webhook",{method:"POST",body,headers})).status).toBe(200);
  await submit();
  await submit();
  const rows=await t.run(ctx=>ctx.db.query("messages").withIndex("by_creator_and_ts",q=>q.eq("creatorId",me)).collect());
  const ids=rows.map(r=>r._id);
  const complete=async (i:number,fail=false)=>{
    const fileId=fail?undefined:await t.run(ctx=>ctx.storage.store(new Blob([movie()],{type:"video/mp4"})));
    const ok=await t.mutation(internal.core.videoBatch.complete,{messageId:ids[i],fileId,tooBig:false});
    return {ok,fileId};
  };
  const ready=async(messageId=ids[ids.length-1])=>t.query(internal.core.burst.decide,{messageId,now:Date.now()});
  return {...test,ids,rows,complete,ready};
}

async function reviewedAlbum() {
  const test=await album([180,180,180],"Could you edit these together and export them?");
  const {t,ids,complete,run,send}=test;
  vi.setSystemTime(now+19_000);
  await complete(2);
  await complete(1,true);
  await complete(0);
  pick=3;
  expect((await run(ids[2])).reason).toBe("edit guide saved");
  const follow=async (question="which one should i keep if i can only use a single clip?")=>{
    vi.setSystemTime(now+90_000);
    const later=await send(question);
    await t.run(ctx=>ctx.db.patch(later,{ts:now+81_000}));
    return later;
  };
  return {...test,follow};
}

describe("signed phone video batches",()=>{
  it("answers a changed question from the same album without offering to edit or asking for a resend",async()=>{
    const {t,send,run,out,guides,ids,complete}=await album(
      [180,180,180],"Can you edit these together and export the video for me?",
    );
    vi.setSystemTime(now+19_000);
    await complete(2);
    await complete(1,true);
    await complete(0);
    pick=3;
    await run(ids[2]);
    const [first]=await out();
    expect(first).toMatch(/can’t edit, export or post your video/i);
    expect(first).toMatch(/clip 3 first, around 2–4s/i);
    expect(first).toContain("Ideas → Edit notes");
    expect(first).toMatch(/open clip 2/i);
    expect(first).not.toMatch(/resend|upload|---|your edit is ready/i);

    vi.setSystemTime(now+90_000);
    const later=await send("actually if i can only keep one?");
    await t.run(ctx=>ctx.db.patch(later,{ts:now+81_000}));
    expect((await run(later)).reason).toBe("edit guide reused");
    const count=vi.mocked(callModel).mock.calls.length;
    expect((await run(later)).reason).toBe("already answered");
    expect(callModel).toHaveBeenCalledTimes(count);
    expect(watchMedia).toHaveBeenCalledTimes(2);
    const replies=await out();
    expect(replies).toHaveLength(2);
    expect(replies[1]).toMatch(/keep clip 3 for the moment a yellow duck falls out\. I couldn’t open clip 2\./i);
    expect(replies[1]).not.toMatch(/resend|upload|export|edit|---|Ideas|surprise is immediate/i);
    const notes=await guides();
    expect(notes.map(n=>n.guide.kind)).toEqual(["choose","edit"]);
    expect(notes[0].guide).toMatchObject({unavailable:[2],steps:[{clip:3,start:2,end:4,scene:"a yellow duck falls out"}]});
    expect(notes[0].guide.steps).toEqual([notes[1].guide.steps[0]]);
    expect(notes[0].guide.expiresAt).toEqual(notes[1].guide.expiresAt);
    const saved=await t.run(ctx=>ctx.db.query("finishes").collect());
    expect(saved.map(f=>f.sourceMessages)).toEqual([ids,ids]);
    expect(saved[0].pickApproval).toMatch(/^[a-f0-9]{64}$/);
    expect(saved[1].pickApproval).toBeUndefined();
    expect(JSON.stringify(notes)).not.toContain(saved[0].pickApproval);
    const requests=vi.mocked(callModel).mock.calls.map(([,r])=>r);
    expect(requests.filter(r=>r.purpose==="edit_guide")).toHaveLength(1);
    expect(requests.filter(r=>r.purpose==="critic")).toHaveLength(1);
    const files=await t.run(ctx=>Promise.all(ids.map(id=>ctx.db.get(id))));
    for (const m of files) if (m?.fileId) expect(JSON.stringify(requests)).not.toContain(m.fileId);
    expect(JSON.stringify(requests)).not.toContain(saved[0].pickApproval);
  });

  it("sends a new creative constraint to the writer and shows the critic the actual pick",async()=>{
    const {run,ids,out,guides,follow}=await reviewedAlbum();
    const request="which clip should i keep if i want the tape first?";
    const later=await follow(request);
    expect((await run(later)).reason).toBe("edit guide saved");
    expect((await guides())[0].guide.kind).toBe("choose");
    expect(await out()).toHaveLength(2);
    const requests=vi.mocked(callModel).mock.calls.map(([,r])=>r);
    const written=requests.filter(r=>r.purpose==="edit_guide");
    expect(written).toHaveLength(2);
    const input=JSON.parse(String(written[1].messages[1].content));
    expect(input.words).toBe(request);
    expect(input.words).not.toContain("export");
    expect(input.clips.map((c:{clip:number})=>c.clip)).toEqual([1,3]);
    expect(input.clips[1].beats.map((b:{timed:boolean})=>b.timed)).toEqual([true,true,false]);
    expect(input.clips[1].beats[1]).not.toHaveProperty("start");
    const reviews=requests.filter(r=>r.purpose==="critic");
    expect(reviews).toHaveLength(2);
    const review=String(reviews[1].messages[1].content);
    expect(review).toContain(request);
    expect(review).toMatch(/keep clip 3.+couldn’t open clip 2/i);
    for (const id of ids) expect(review).not.toContain(id);
    expect(watchMedia).toHaveBeenCalledTimes(2);
  });

  it("never falls back to old advice after a critic objects to the new choice",async()=>{
    const {run,out,guides,follow}=await reviewedAlbum();
    vi.mocked(callModel).mockImplementation(async(_,a)=>{
      if(a.purpose==="edit_guide") return reply({title:"Duck",steps:[{clip:3,beat:2,why:"Start as the duck falls out."}]});
      if(a.purpose==="critic") return reply({pass:false,problems:["unsafe"],note:"hold this"});
      return reply({});
    });
    const later=await follow("which one should i keep for a paid post?");
    expect((await run(later)).reason).toBe("edit guide unavailable");
    const count=vi.mocked(callModel).mock.calls.length;
    expect((await run(later)).reason).toBe("already answered");
    expect(callModel).toHaveBeenCalledTimes(count);
    expect(await guides()).toHaveLength(1);
    expect(await out()).toHaveLength(2);
    expect((await out())[1]).not.toMatch(/duck|keep clip|resend|upload/i);
    expect(vi.mocked(callModel).mock.calls.filter(([,a])=>a.purpose==="critic")).toHaveLength(2);
  });

  it.each(["invalid","soft"] as const)("does not reuse an edit when the critic verdict is %s",async mode=>{
    const defaultModel=vi.mocked(callModel).getMockImplementation()!;
    vi.mocked(callModel).mockImplementation(async(ctx,a)=>a.purpose==="critic"
      ? reply(mode==="invalid" ? {} : {pass:false,problems:["off_voice"],note:"wordy"})
      : defaultModel(ctx,a));
    const {run,t,follow}=await reviewedAlbum();
    expect((await t.run(ctx=>ctx.db.query("finishes").first()))?.pickApproval).toBeUndefined();
    vi.mocked(callModel).mockImplementation(defaultModel);
    expect((await run(await follow())).reason).toBe("edit guide saved");
    expect(vi.mocked(callModel).mock.calls.filter(([,a])=>a.purpose==="edit_guide")).toHaveLength(2);
  });

  it.each(["rules","preferences","changed source","legacy","changed approval","changed guide"] as const)(
    "requires fresh review after %s",async change=>{
      const {run,t,follow,me,ids,guides}=await reviewedAlbum();
      const initial=(await guides())[0];
      await t.run(async ctx=>{
        if(change==="rules") await ctx.db.insert("directives",{creatorId:me,kind:"correction",verbatim:"Skip long intros.",active:true,createdAt:now+30_000});
        if(change==="preferences") await ctx.db.patch(me,{creativePrefs:{camera:"hands",updatedAt:now+30_000}});
        if(change==="legacy") await ctx.db.patch(initial.id,{pickApproval:undefined});
        if(change==="changed approval") await ctx.db.patch(initial.id,{pickApproval:"f".repeat(64)});
        if(change==="changed guide") await ctx.db.patch(initial.id,{guide:{...initial.guide,title:"Different title"}});
        if(change==="changed source") {
          const watch=(await ctx.db.get(ids[0]))!.draftWatch!;
          await ctx.db.patch(ids[0],{draftWatch:{...watch,card:{...watch.card,about:"a second box"}}});
        }
      });
      expect((await run(await follow())).reason).toBe("edit guide saved");
      expect(vi.mocked(callModel).mock.calls.filter(([,a])=>a.purpose==="edit_guide")).toHaveLength(2);
      expect(watchMedia).toHaveBeenCalledTimes(2);
    });

  it.each(["other owner","reordered","changed correction","expired source","expired guide","opt-out","contact change",
    "forgotten","removed","newer correction"] as const)("holds a stale pick after %s",async change=>{
    const {t,follow,me,other,ids,out,guides,send}=await reviewedAlbum();
    const messageId=await follow();
    const initial=(await guides())[0];
    await t.run(async ctx=>{
      if(change==="other owner") await ctx.db.patch(ids[0],{creatorId:other});
      if(change==="expired source") await ctx.db.patch(ids[0],{draftExpiresAt:Date.now()});
      if(change==="expired guide") await ctx.db.patch(initial.id,{expiresAt:Date.now()});
      if(change==="opt-out") await ctx.db.patch(me,{channel:{kind:"imessage",paired:true,optedOutAt:Date.now()}});
      if(change==="contact change") await ctx.db.patch(me,{contactEpoch:2});
      if(change==="forgotten") await ctx.db.patch(ids[2],{memoryExcludedAt:Date.now()});
      if(change==="removed") await ctx.db.delete(initial.id);
    });
    if(change==="newer correction") await send("hold on");
    expect(await t.mutation(internal.agent.draftGuide.useOpening,{creatorId:me,messageId,
      sourceMessages:change==="reordered"?[...ids].reverse():ids,skipThrough:change==="changed correction"?1:0,paid:false})).toBe("held");
    expect(await out()).toHaveLength(1);
  });

  it("reserves one turn on duplicate webhooks, waits on unfinished downloads and preserves the original positions",async()=>{
    const {t,run,out,guides,ids,rows,ready,complete}=await album();
    expect(rows.map(r=>r.channelMessageId)).toEqual(["album:att0","album:att1","album:att2"]);
    expect((await t.run(ctx=>ctx.db.query("jobs").collect())).filter(j=>j.kind==="converse")).toHaveLength(1);
    vi.setSystemTime(now+18_000);
    expect((await complete(2)).ok).toBe(true);
    expect((await ready()).act).toBe("wait");
    await complete(1,true);
    await complete(0);
    expect((await ready()).act).toBe("run");
    pick=3;
    await run(ids[2]);
    expect(watchMedia).toHaveBeenCalledTimes(2);
    expect((await guides())[0].guide).toMatchObject({sourceCount:3,unavailable:[2]});
    expect((await out())[0]).toMatch(/clip 3[\s\S]*open clip 2/i);
  });
  it("rejects late storage writes after the bounded wait and lets a more recent question own the answer",async()=>{
    const {t,ids,send,ready,complete,run,out}=await album();
    const last=await send("which one should i post?");
    vi.setSystemTime(now+20_000);
    expect((await ready(ids[2])).act).toBe("skip");
    expect((await ready(last)).act).toBe("wait");
    await complete(0);
    await complete(1);
    vi.setSystemTime(now+135_000);
    expect((await ready(last)).act).toBe("run");
    const late=await complete(2);
    expect(late.ok).toBe(false);
    expect(await t.run(ctx=>ctx.storage.get(late.fileId!))).toBeNull();
    await run(last);
    expect((await out())[0]).toMatch(/open clip 3/);
  });
  it("does not download over-limit files or the earliest files of a long album",async()=>{
    const {rows}=await album([140,150,161e6,90,10,15]);
    expect(rows.map(r=>r.draftIssue)).toEqual(["omitted","omitted","size",undefined,undefined,undefined]);
    expect(rows.filter(r=>r.draftIncomingUntil)).toHaveLength(3);
    expect(watchMedia).not.toHaveBeenCalled();
  });
  it("honors STOP even on a message with clips",async()=>{
    const {rows}=await album([100,100],"STOP");
    expect(rows).toEqual([]);
    expect(watchMedia).not.toHaveBeenCalled();
  });
  it("discards a download racing a channel change",async()=>{
    const {me,t,complete}=await album();
    await t.run(ctx=>ctx.db.patch(me,{contactEpoch:1}));
    const late=await complete(1);
    expect(late.ok).toBe(false);
    expect(await t.run(ctx=>ctx.storage.get(late.fileId!))).toBeNull();
  });
});
