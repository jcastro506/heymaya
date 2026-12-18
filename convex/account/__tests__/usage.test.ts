import {convexTest} from "convex-test";
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {api, internal} from "../../_generated/api";
import type {Doc,Id} from "../../_generated/dataModel";
import schema from "../../schema";
import {modules} from "../../../tests/_modules";
import {seedCreator} from "../../../tests/lib/creatorRow";
import {DAY_MS, marks, messageMarks, observe, projectMarks, usageFor, VERSION} from "../../lib/usage";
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
    {beta:{...beta,joinedAt:start+1}},{beta:{...beta,adultConfirmedAt:start+1}},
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
    expect(row?.days).toEqual([{day:0,flags:["paired","messageIn","paused","started","projectCreated","filmed","editing"]},
      {day:1,flags:["messageIn"]}]);
    expect(JSON.stringify(row)).not.toMatch(/private|first-pairing|1202555|@example/);
  });
  it("records existing phone status without inventing a pairing event",async()=>{
    const {enroll,read,t,owner} = await setup({channel:{paired:true,pairedAt:start-DAY_MS}});
    expect(await enroll()).toBe(true);
    await t.run(ctx=>observe(ctx.db,owner,["posted","linkedPost"]));
    expect(await read()).toMatchObject({alreadyPaired:true,days:[{day:0,flags:["posted","linkedPost"]}]});
  });
  it("never treats preparing a draft, a failed claim or a stale pairing as current evidence",async()=>{
    const {enroll,user,t,read} = await setup({channel:{paired:false,kind:"imessage",line:"+12025550101"}});
    await enroll();
    const link = await user.mutation(api.core.pairing.createPairingLink,{});
    expect(link.ok).toBe(true);
    expect((await user.mutation(api.core.pairing.createPairingLink,{})).token).toBe(link.token);
    expect((await t.mutation(internal.core.pairing.claimPairingByPhone,
      {token:"unknown",phone:"+12025550102"})).paired).toBe(false);
    expect((await read())?.days).toEqual([]);
    expect((await t.mutation(internal.core.pairing.claimPairingByPhone,
      {token:link.token,phone:"+12025550102",now:start-1})).paired).toBe(true);
    expect((await read())?.days).toEqual([]);
  });
  it("tracks a newly saved shoot and its first filmed step without backfilling or counting later editing",async()=>{
    const {enroll,user,read} = await setup();
    const old = await user.mutation(api.ui.project,{stage:"planned",title:"A prior idea"});
    vi.setSystemTime(start+100);
    await enroll();
    await user.mutation(api.ui.project,{ideaId:old.ideaId,stage:"editing"});
    await user.mutation(api.ui.project,{ideaId:old.ideaId,stage:"filmed"});
    expect((await read())?.days).toEqual([{day:0,flags:["started","filmed","editing"]}]);
    vi.setSystemTime(start+DAY_MS+100);
    const plan = await user.mutation(api.onboarding.starter.create,
      {subject:"my scratched blue mug",format:"change",camera:"hands",minutes:10});
    expect(plan.ok).toBe(true);
    vi.setSystemTime(start+2*DAY_MS+100);
    await user.mutation(api.ui.project,{ideaId:plan.ideaId,stage:"filmed"});
    await user.mutation(api.ui.project,{ideaId:plan.ideaId,stage:"filmed"});
    vi.setSystemTime(start+3*DAY_MS+100);
    await user.mutation(api.ui.project,{ideaId:plan.ideaId,stage:"ready"});
    await user.mutation(api.ui.project,{ideaId:plan.ideaId,stage:"filmed"});
    const row = await read();
    expect(row?.days.slice(1)).toEqual([
      {day:1,flags:["started","projectCreated"]},
      {day:2,flags:["started","filmed","markedFilmed"]},
      {day:3,flags:["started","filmed","ready"]},
    ]);
    expect(JSON.stringify(row)).not.toContain("mug");
    expect(JSON.stringify(row)).not.toContain(plan.ideaId!);
  });
  it("rejects replayed project milestones and changes of owner",()=>{
    const project = {stage:"filmed",startedAt:start-1,changedAt:start-1,filmedAt:start-1};
    const old = {project,creatorId:"one"} as Doc<"ideas">;
    expect(projectMarks(null,old)).toEqual([]);
    const fresh = {project:{...project,stage:"filmed",startedAt:start,changedAt:start,filmedAt:start},
      creatorId:"another"} as Doc<"ideas">;
    expect(projectMarks({...old,project:undefined},fresh)).toEqual([]);
    expect(projectMarks(null,fresh)).toEqual(["started","projectCreated","filmed","markedFilmed"]);
    const editing = {...fresh,project:{...fresh.project!,stage:"editing" as const,filmedAt:undefined}};
    expect(projectMarks(editing,{...fresh,project:{...fresh.project!,changedAt:start+1}})).toEqual(["started","filmed"]);
  });
  it("rejects a displaced grant even if its revision is unchanged",async()=>{
    const {enroll,user,grant,read,t,message} = await setup();
    await enroll();
    const row = (await read())!;
    await t.run(ctx=>ctx.db.patch(row._id,{since:start-1,expiresAt:row.expiresAt-1,useful:"off"}));
    expect(await user.query(api.account.usage.settings,{})).toMatchObject({enabled:false,useful:null});
    expect(await user.mutation(api.account.usage.feedback,{...grant,useful:"helpful"})).toBe(false);
    await message();
    expect((await read())?.days).toEqual([]);
    expect(await user.mutation(api.account.usage.choose,{...grant,enabled:true})).toBe(true);
    expect(await read()).toMatchObject({since:start,revision:2,days:[]});
    expect((await read())?.useful).toBeUndefined();
  });
  it("keeps beta seats out of the separate legacy message report regardless of study choice",async()=>{
    const channel = {paired:true,pairedAt:start-DAY_MS,kind:"imessage"};
    const {t,enroll,message} = await setup({channel});
    await message();
    await t.run(ctx=>seedCreator(ctx,"legacy",{channel}));
    const legacy = () => t.query(internal.onboarding.firstWeekMetrics.report,{});
    expect((await legacy()).summary.creators).toBe(1);
    await enroll();
    expect((await legacy()).creators).toHaveLength(1);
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

// Mixed opt-in histories. Some records arrive out of order and some
// attendees only have the earlier, less specific activity flags.
function milestones(age=28) {
  return group(30,age).map((r,i) => {
    const flags:Doc<"pilotUsage">["days"][number]["flags"] = [];
    if (i>=5 && i<20) flags.push("paired");
    if (i<25) flags.push("started");
    if (i<20) flags.push("projectCreated","filmed");
    if (i<15) flags.push("markedFilmed");
    if (i>=15 && i<20) flags.push("editing");
    r.alreadyPaired = i<5;
    r.days = [{day:[0,6,27][Math.floor(i/5)%3],flags}];
    if (i<5) r.days.unshift({day:27,flags:["started","projectCreated"]});
    if (i>=25) for (const day of [-1,0.5,28]) r.days.push({day,flags:["paired","started","projectCreated","filmed","markedFilmed"]});
    return r;
  });
}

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
  it("compares creator work in weeks one and four of the same active grant",()=>{
    const rows = group(20,28);
    for (const [i,r] of rows.entries()) {
      r.days = i<5 ? [{day:i===0?27:21,flags:["editing"]},{day:6,flags:["started"]}] :
        i<10 ? [{day:0,flags:["sharedDraft"]},{day:20,flags:["ready"]},{day:21,flags:["editGuide"]},{day:28,flags:["posted"]}] :
        i<15 ? [{day:7,flags:["started"]},{day:21,flags:["posted"]}] :
        [{day:0,flags:["messageIn","open"]},{day:22,flags:["messageDelivered","suggestion"]}];
    }
    const report = pilotSummary(rows,25,start);
    expect(report.month).toMatchObject({participants:20,repeat:15,retention:{firstWeek:10,returned:5}});
    expect(report.week).toBeNull();
    expect(pilotSummary(rows,25,start-1).week?.retention).toBeNull();
    expect(pilotSummary(rows,25,start+7*DAY_MS).month).toBeNull();
    expect(JSON.stringify(report.month?.retention)).not.toMatch(/private|since|day|creator|slot|revision/i);
  });
  it("counts distinct days even for duplicate flags and protects nested repeat totals",()=>{
    const rows = group(15,28);
    for (const [i,r] of rows.entries()) {
      r.days = i<10 ? [{day:0,flags:["posted"]},{day:0,flags:["posted"]}] : [];
      if (i<5) r.days.push({day:21,flags:["posted"]});
    }
    expect(pilotSummary(rows,20,start).month).toMatchObject({repeat:5,repeatPost:5,retention:{firstWeek:10,returned:5}});
    rows[10].days = [{day:9,flags:["started"]},{day:10,flags:["editing"]}];
    expect(pilotSummary(rows,20,start).month).toMatchObject({repeat:6,repeatPost:null,retention:null});
  });
  it.each([[10,4],[10,6],[21,5]])("withholds a sparse return, absence or entry complement for %i active and %i returning",(active,returned)=>{
    const rows = group(25,28);
    for (const [i,r] of rows.entries()) {
      r.days = i<active ? [{day:0,flags:["started"]}] : [];
      if (i<returned) r.days.push({day:21,flags:["posted"]});
    }
    expect(pilotSummary(rows,30,start).month?.retention).toBeNull();
  });
  it("withholds retention if a visible first-week milestone would reveal a small difference",()=>{
    const rows = group(20,28);
    for (const [i,r] of rows.entries()) {
      r.days = i<15 ? [{day:i<10?0:8,flags:i<6?["started","projectCreated"]:["started"]}] : [];
      if (i<5) r.days.push({day:21,flags:["sharedDraft"]});
    }
    const month = pilotSummary(rows,25,start).month!;
    expect(month.onboarding.projectCreated?.timing?.firstDay).toBe(6);
    expect(month.retention).toBeNull();
  });
  it("measures each first observed milestone independently, including boundary days and missing evidence",()=>{
    const month = pilotSummary(milestones(),40,start).month!;
    const timing = {firstDay:5,restOfWeek:5,afterwards:5};
    expect(month.onboarding).toEqual({
      entry:{alreadyPaired:5,unpaired:25},
      pairing:{observed:15,noEvidence:10,timing},
      projectCreated:{observed:20,noEvidence:10,timing:{...timing,firstDay:10}},
      markedFilmed:{observed:15,noEvidence:15,timing},
    });
    expect(month.appOnly).toBe(10);
    const week = pilotSummary(milestones(7),40,start).week!;
    expect(week.onboarding.pairing).toEqual({observed:10,noEvidence:15,timing:{...timing,afterwards:0}});
    expect(week.onboarding.projectCreated).toEqual({observed:15,noEvidence:15,timing:{...timing,firstDay:10,afterwards:0}});
    expect(week.onboarding.markedFilmed).toEqual({observed:10,noEvidence:20,timing:{...timing,afterwards:0}});
  });
  it("does not turn a delivery, draft, vote or historical stage into an onboarding outcome",()=>{
    const rows = group(10);
    for (const [i,r] of rows.entries()) r.days = i%2===0 ? [{day:0,
      flags:["messageIn","messageDelivered","suggestion","draft","handoff","sent","replied","sharedDraft","started","filmed","editing"]}] : [];
    const result = pilotSummary(rows,20,start);
    expect(result.usefulness).toEqual({helpful:5,off:5,missing:0});
    expect(result.week?.counts).toMatchObject({messageDelivered:5,draft:5,started:5,filmed:5});
    expect(result.week?.onboarding).toEqual({entry:{alreadyPaired:5,unpaired:5},pairing:null,projectCreated:null,markedFilmed:null});
  });
  it("suppresses sparse timing, re-pairs and the complement of a narrower milestone",()=>{
    const rows = milestones();
    rows[0].days[1].flags.push("paired"); // one re-pair among five already paired
    rows[5].days[0].day = 0; // only four first observations in days 2–7
    rows[15].days[0].flags.push("markedFilmed"); // four with broad footage evidence alone
    const r = pilotSummary(rows,40,start).month!;
    expect(r.onboarding.pairing).toEqual({observed:15,noEvidence:10,timing:null});
    expect(r.onboarding.projectCreated).toEqual({observed:20,noEvidence:10,timing:null});
    expect(r.counts).toMatchObject({paired:null,filmed:20,markedFilmed:null});
    expect(r.onboarding.markedFilmed).toBeNull();
    rows[0].alreadyPaired = false;
    expect(pilotSummary(rows,40,start).month).toMatchObject({
      counts:{paired:null},appOnly:null,onboarding:{entry:null,pairing:null},
    });
  });
  it("rechecks each active seat and grant on an operator snapshot and suppresses after withdrawal",async()=>{
    const t = convexTest(schema,modules);
    const since = start-7*DAY_MS;
    const owner = await t.run(async ctx=>{
      const ids:Id<"creators">[] = [];
      for (let i=0;i<23;i++) {
        const slot = i+1;
        await ctx.db.insert("betaInvites",{slot,issuedAt:since-1000,expiresAt:since+1000,redeemedAt:since,tier:"partner"});
        const creatorId = await seedCreator(ctx,"maker_"+i,{
          beta:{slot:i===18 ? 30 : slot,joinedAt:since,adultConfirmedAt:i===22?0:since},
          plan:i===19 ? {status:"trialing",founding:true} : plan,
          usageConsent:{enabled:i!==15,version:VERSION,revision:i===16?2:1,changedAt:i===17?since+1:since},
          ...(i===20 ? {clerkUserId:"eval_nonmember"} : {}),
        });
        ids.push(creatorId);
        await ctx.db.insert("pilotUsage",{creatorId,revision:1,version:VERSION,since,expiresAt:since+35*DAY_MS,
          alreadyPaired:i>=10,days:i<5 ? [{day:0,flags:["paired","started","projectCreated","filmed","markedFilmed"]}] : []});
        if (i===21) await ctx.db.delete(creatorId); // a dangling study row
      }
      return ids[0];
    });
    vi.stubEnv("MAYA_OPERATOR_SUBJECTS","user_Op");
    vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN","https://example.test");
    const operator = t.withIdentity({issuer:"https://example.test",subject:"user_Op"});
    const report = await operator.query(api.ops.pilot,{});
    expect(report).toMatchObject({admitted:23,volunteers:15,week:{participants:15,onboarding:{
      entry:{alreadyPaired:5,unpaired:10},pairing:{observed:5,noEvidence:5},
      projectCreated:{observed:5,noEvidence:10},markedFilmed:{observed:5,noEvidence:10},
    }}});
    expect(JSON.stringify(report)).not.toContain(owner);
    expect(JSON.stringify(report)).not.toMatch(/maker_|creatorId|slot|example|\d{10}|revision|expires|since|channel|body|token/i);
    const creator = t.withIdentity({subject:"u_maker_0"});
    expect(await creator.mutation(api.account.usage.choose,{owner,revision:1,version:VERSION,enabled:false})).toBe(true);
    expect(await operator.query(api.ops.pilot,{})).toMatchObject({volunteers:14,
      week:{counts:{paired:null,projectCreated:null,markedFilmed:null},appOnly:null,
        onboarding:{pairing:null,projectCreated:null,markedFilmed:null}}});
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
