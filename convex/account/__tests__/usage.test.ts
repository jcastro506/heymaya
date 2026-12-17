import {convexTest} from "convex-test";
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {api, internal} from "../../_generated/api";
import type {Doc,Id} from "../../_generated/dataModel";
import schema from "../../schema";
import {modules} from "../../../tests/_modules";
import {seedCreator} from "../../../tests/lib/creatorRow";
import {DAY_MS, marks, messageMarks, observe, usageFor, VERSION} from "../../lib/usage";
import {pilotSummary} from "../../ops";

const start = Date.UTC(2026,10,2,16);
const beta = {slot:1,joinedAt:start,adultConfirmedAt:start};
const plan = {status:"comped",tier:"partner",founding:false};
async function setup(overrides:Record<string,unknown> = {}) {
  const t = convexTest(schema,modules);
  const owner = await t.run(ctx=>seedCreator(ctx,"maker",{beta,plan,...overrides}));
  const user = t.withIdentity({subject:"u_maker"});
  const lease = {owner,revision:0,version:VERSION};
  const grant = {...lease,revision:1};
  const enroll = () => user.mutation(api.account.usage.choose,{...lease,enabled:true});
  const read = () => t.run(ctx=>usageFor(ctx.db,owner));
  const message = (ts = Date.now()) => t.mutation(internal.core.messages.recordInbound,
    {creatorId:owner,surface:"imessage",body:"a private phrase",ts});
  return {t,owner,user,lease,grant,enroll,read,message};
}
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(start);});
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();});

describe("optional learning",()=>{
  it("leaves accounts out by default, including messages, pauses and phone drafts",async()=>{
    const {user,t,message,read,lease} = await setup();
    expect(await t.query(api.account.usage.settings,{})).toBeNull();
    expect(await user.query(api.account.usage.settings,{})).toEqual({...lease,enabled:false,hasPost:false,until:null,useful:null,feeling:null});
    await message();
    await user.mutation(api.ui.project,{stage:"editing",title:"a private title"});
    await user.mutation(api.ui.updateSettings,{paused:true});
    expect(await read()).toBeNull();
    expect(await user.mutation(api.account.usage.feedback,{...lease,useful:"helpful"})).toBe(false);
  });
  it.each([{beta:undefined},{beta:{...beta,slot:51}},{beta:{...beta,adultConfirmedAt:0}},
    {plan:{status:"trialing",founding:false}},{plan:{...plan,status:"deleting"}}])("rejects ineligible accounts %o",async patch=>{
    const {user,enroll} = await setup(patch);
    expect(await user.query(api.account.usage.settings,{})).toBeNull();
    expect(await enroll()).toBe(false);
  });
  it("cannot enroll a test clone, an older version or a different signed-in person",async()=>{
    const {user,lease,grant,t,enroll,read} = await setup();
    const other = t.withIdentity({subject:"eval_other"});
    const clone = await t.run(ctx=>seedCreator(ctx,"other",{clerkUserId:"eval_other",beta:{...beta,slot:2},plan}));
    expect(await other.mutation(api.account.usage.choose,{...lease,owner:clone,enabled:true})).toBe(false);
    expect(await other.mutation(api.account.usage.choose,{...lease,enabled:true})).toBe(false);
    expect(await user.mutation(api.account.usage.choose,{...lease,version:0,enabled:true})).toBe(false);
    expect(await enroll()).toBe(true);
    expect(await enroll()).toBe(false);
    expect(await other.mutation(api.account.usage.feedback,{...grant,useful:"off"})).toBe(false);
    expect(await other.mutation(api.account.usage.choose,{...grant,enabled:false})).toBe(false);
    expect(await read()).toMatchObject({days:[],revision:1});
    expect(await other.query(api.account.usage.settings,{})).toBeNull();
  });
  it("stores one fixed flag per day through actual pairing, project, text and pause mutations",async()=>{
    const {owner,enroll,user,t,read,message} = await setup({pairingToken:"first",pairingExpiresAt:start+60_000});
    expect(await enroll()).toBe(true);
    await message();
    await t.mutation(internal.core.messages.recordInbound,{creatorId:owner,surface:"web",body:"browser only"});
    vi.setSystemTime(start+5_000);
    const pair = await t.mutation(internal.core.pairing.claimPairingByPhone,{token:"first",phone:"+12025550173",channelMessageId:"first-pairing"});
    expect(pair.paired).toBe(true);
    expect(await read()).toMatchObject({days:[{day:0,flags:["paired","messageIn"]}],alreadyPaired:false});
    await message(); await message(); await message(start-1);
    const task = await user.mutation(api.ui.project,{stage:"planned",title:"private project title"});
    expect(task.ok).toBe(true);
    vi.setSystemTime(start+5_100);
    expect((await user.mutation(api.ui.project,{ideaId:task.ideaId,stage:"editing"})).ok).toBe(true);
    expect((await user.mutation(api.ui.updateSettings,{paused:true})).ok).toBe(true);
    vi.setSystemTime(start+5_000+DAY_MS);
    await message();
    const row = await read();
    expect(row?.days).toEqual([{day:0,flags:["paired","messageIn","paused","started","filmed","editing"]},
      {day:1,flags:["messageIn"]}]);
    expect(JSON.stringify(row)).not.toMatch(/private|first-pairing|1202555|@example/);
  });
  it("records existing phone status without inventing a pairing event",async()=>{
    const {enroll,read,t,owner} = await setup({channel:{paired:true,pairedAt:start-DAY_MS}});
    expect(await enroll()).toBe(true);
    await t.run(ctx=>observe(ctx.db,owner,["posted","linkedPost"]));
    expect(await read()).toMatchObject({alreadyPaired:true,days:[{day:0,flags:["posted","linkedPost"]}]});
  });
  it("selects, changes and clears the latest answers independently",async()=>{
    const {enroll,user,grant,read,t,owner} = await setup();
    await enroll();
    const answer = api.account.usage.feedback;
    expect(await user.mutation(answer,{...grant})).toBe(false);
    expect(await user.mutation(answer,{...grant,feeling:"proud"})).toBe(false);
    const insert = (id: Id<"creators">) => t.run(ctx=>ctx.db.insert("ideas",{creatorId:id,fit:"yes",fitWhy:"private",
      status:"sent",version:{hook:"personal"},messageText:"private brief",evidenceLinks:[],createdAt:start,
      produced:{skillVersion:"t",model:"t",thresholdsVersion:"t"}}));
    const other = await t.run(ctx=>seedCreator(ctx,"other"));
    const idea = await insert(owner);
    expect(await user.mutation(api.account.usage.briefOpened,{...grant,idea:await insert(other)})).toBe(false);
    expect(await user.mutation(api.account.usage.briefOpened,{...grant,idea})).toBe(true);
    expect(await user.mutation(api.account.usage.briefOpened,{...grant,idea})).toBe(true);
    expect(await user.mutation(api.taste.events.markPosted,{ideaId:idea})).toEqual({ok:true});
    expect(await user.mutation(api.taste.events.markPosted,{ideaId:idea})).toEqual({ok:true});
    expect((await read())?.days).toEqual([{day:0,flags:["briefOpened","posted"]}]);
    expect(await user.query(api.account.usage.settings,{})).toMatchObject({hasPost:true});
    expect(await user.mutation(answer,{...grant,feeling:"unsure",useful:"helpful"})).toBe(true);
    expect(await user.mutation(answer,{...grant,feeling:"proud"})).toBe(true);
    expect(await read()).toMatchObject({useful:"helpful",feeling:"proud"});
    expect(await user.mutation(answer,{...grant,useful:"clear"})).toBe(true);
    expect(await user.query(api.account.usage.settings,{})).toMatchObject({enabled:true,feeling:"proud",useful:null});
    await expect(user.mutation(answer,{...grant,useful:"free text" as "off"})).rejects.toThrow();
  });
  it("withdraws immediately even from an old app, resists a stale rejoin and keeps a new grant empty",async()=>{
    const {enroll,user,grant,read,message,t} = await setup();
    await enroll(); await message();
    const old = await read();
    expect(await user.mutation(api.account.usage.choose,{...grant,enabled:false,version:0})).toBe(true);
    await message();
    expect(await read()).toBeNull();
    expect(await enroll()).toBe(false);
    vi.setSystemTime(start+DAY_MS);
    expect(await user.mutation(api.account.usage.choose,{...grant,revision:2,enabled:true})).toBe(true);
    expect(await user.mutation(api.account.usage.feedback,{...grant,feeling:"proud"})).toBe(false);
    await message(start+1);
    await t.mutation(internal.account.usage.expire,{id:old!._id});
    expect(await read()).toMatchObject({days:[],revision:3});
    expect((await user.mutation(api.account.deletion.requestDelete,{confirm:"DELETE"})).ok).toBe(true);
    expect(await read()).toBeNull();
  });
  it("ignores activity outside the grant and expires even while cleanup is delayed",async()=>{
    const {enroll,t,user,grant,read,message} = await setup();
    await enroll();
    const row = (await read())!;
    expect(row.expiresAt).toBe(start+35*DAY_MS);
    vi.setSystemTime(row.expiresAt-1);
    await t.mutation(internal.account.usage.expire,{id:row._id});
    expect(await user.mutation(api.account.usage.choose,{...grant,enabled:true})).toBe(true);
    expect((await read())?.expiresAt).toBe(row.expiresAt);
    vi.setSystemTime(row.expiresAt);
    expect(await user.query(api.account.usage.settings,{})).toMatchObject({enabled:false,until:null});
    expect(await user.mutation(api.account.usage.feedback,{...grant,useful:"helpful"})).toBe(false);
    await message();
    await user.mutation(api.ui.updateSettings,{paused:true});
    expect((await read())?.days).toEqual([]);
    await t.mutation(internal.account.usage.expire,{id:row._id});
    expect(await read()).toBeNull();
    expect(await user.query(api.account.usage.settings,{})).toMatchObject({enabled:false,revision:2});
  });
  it("waits for a first delivery receipt and excludes held bubbles, control events and duplicates",()=>{
    const out = {direction:"out",proactive:true,deliveredAt:start} as Doc<"messages">;
    const failed = {...out,deliveredAt:undefined,deliveryError:"timeout"};
    expect(messageMarks(null,failed)).toEqual([]);
    expect(messageMarks(failed,out)).toEqual(["messageDelivered","suggestion","recovered"]);
    expect(messageMarks(out,out)).toEqual([]);
    expect(messageMarks(null,{...out,heldReason:"blocked"})).toEqual([]);
    expect(messageMarks(null,{...out,direction:"in",kind:"pairing"})).toEqual([]);
    expect(messageMarks(null,{...out,direction:"in",fileMime:"video/mp4"})).toEqual(["messageIn","sharedDraft"]);
  });
});

function participant(i:number,day=7):Doc<"pilotUsage"> {
  return {
    _id:("row"+i) as Id<"pilotUsage">,_creationTime:start,creatorId:("private"+i) as Id<"creators">,
    since:start-day*DAY_MS,alreadyPaired:i%2===1,revision:1,version:VERSION,
    expiresAt:start+(35-day)*DAY_MS,days:i%2===0 ? [
      {day:-1,flags:["pass"]},{day:0,flags:["started","ready","messageIn"]},
      {day:6,flags:["posted"]},{day:7,flags:["sharedDraft"]},{day:28,flags:["open"]},
    ] : [],
    useful:i%2===0?"helpful":"off",feeling:i===0?"unsure":"proud",
  };
}
const group = (count:number,day=7,offset=0) => Array.from({length:count},(_,i)=>participant(i+offset,day));
describe("pilot report",()=>{
  it("denies the console to creators and unrelated issuers",async()=>{
    const {user,t} = await setup();
    vi.stubEnv("MAYA_OPERATOR_SUBJECTS","user_Op");
    vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN","https://example.test");
    expect(await user.query(api.ops.pilot,{})).toBeNull();
    expect(await t.withIdentity({issuer:"https://other.test",subject:"user_Op"}).query(api.ops.pilot,{})).toBeNull();
    expect(await t.withIdentity({issuer:"https://example.test",subject:"user_Op"}).query(api.ops.pilot,{}))
      .toMatchObject({admitted:null,volunteers:null,version:VERSION});
  });
  it("suppresses both sparse groups and any complementary cell that reveals them",()=>{
    expect(pilotSummary(group(4),4,start).admitted).toBeNull();
    expect(pilotSummary(group(9),15,start).volunteers).toBeNull();
    expect(pilotSummary(group(10),14,start).volunteers).toBeNull();
    expect(pilotSummary([...group(10),participant(10,6)],16,start).week).toBeNull();
    const visible = pilotSummary(group(11),16,start);
    expect(visible.week?.counts.posted).toBe(6);
    expect(visible.week?.feeling).toBeNull();
    expect(visible.usefulness).toEqual({helpful:6,off:5,missing:0});
    expect(visible.month).toBeNull();
    expect(JSON.stringify(visible)).not.toMatch(/private|anchor|revision|creatorId|row0|since/);
  });
  it("uses disjoint mature groups and excludes expired, pre-enrollment, out-of-window and old-version observations",()=>{
    const mixed = [...group(10),...group(10,28,10),...group(15,6,20),...group(5,35,35),...group(5,7,40).map(r=>({...r,version:0}))];
    const result = pilotSummary(mixed,50,start);
    expect(result).toMatchObject({volunteers:35,groups:{immature:15,week:10,month:10},
      week:{participants:10,repeat:5,appOnly:5,counts:{sharedDraft:null,posted:5,pass:null,open:null}},
      month:{participants:10,repeat:5,counts:{sharedDraft:5,posted:5,pass:null,open:null}}});
    expect(Object.keys(result.week!.counts)).toEqual([...marks]);
  });
});

it("separates confirmed and reported publications, repeat work, incomplete answers and first week",()=>{
  const rows = group(40,28).map((r,i):Doc<"pilotUsage"> => ({...r,
    days:i>=30 ? [] : [
      {day:i<10 ? 0 : i<20 ? 3 : 15,flags:i<10 ? ["posted","linkedPost"] : ["posted"]},
      ...(i%2 === 0 ? [{day:18,flags:["posted" as const]}] : []),
    ],
    feeling:i<10?"proud":i<15?"unsure":i<20?"no":undefined,
  }));
  const r = pilotSummary(rows,50,start);
  expect(r.month).toMatchObject({participants:40,repeatPost:15,counts:{linkedPost:10,posted:30},
    firstPost:{firstDay:10,restOfWeek:10,afterwards:10},feeling:{proud:10,unsure:5,no:5,missing:10}});
  rows[0].feeling="no";
  rows[10].feeling=undefined;
  expect(pilotSummary(rows,50,start).month?.feeling).toBeNull();
});
