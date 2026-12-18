import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { api, internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import { deviceBusyOf } from "../../calendar/device";
import { DAY_MS as DAY, STUDY_DAYS, VERSION } from "../../lib/usage";
import schema from "../../schema";
import { CALENDAR_DAYS, MESSAGE_DAYS, OAUTH_STATE_HOURS } from "../retention";

const now = Date.UTC(2026, 11, 17, 13);
const before = now - MESSAGE_DAYS * DAY;
const calendarBefore = now - CALENDAR_DAYS * DAY;
const stateBefore = now - OAUTH_STATE_HOURS * 3_600_000;
const sweep = internal.core.retention.nightly;
const noCounts = { messages: 0, calendarEvents: 0, oauthStates: 0 };
const database = () => convexTest({ schema, modules, transactionLimits: true });
type Test = ReturnType<typeof database>;
const workers = (t: Test) => t.run(ctx => ctx.db.system.query("_scheduled_functions").take(100));
async function drain(t: Test) {
  await t.finishAllScheduledFunctions(() => vi.runAllTimers(), 100);
  expect((await workers(t)).every(job => ["success","canceled"].includes(job.state.kind))).toBe(true);
}
function event(creatorId: Id<"creators">, start: number, label: string) {
  return { creatorId, calendarId: "default", externalId: label, title: label, start, end: start + 5000, allDay: false,
    recurring: false, class: "routine" as const, classifiedBy: "code" as const, status: "active" as const,
    updatedAt: now, createdAt: now };
}
function note(creatorId: Id<"creators">, kind: Doc<"personalRecords">["kind"], at: number) {
  return { creatorId, kind, at, active: true, text:"private fixture", key:kind, sourceMessageIds:[],sourcePostIds:[],sourceNoteIds:[] };
}
function device(busyAt: number) {
  return { status:"granted" as const, grant:"fresh-permission", at: now-10*DAY, busyAt, busy:[{s:now,e:now+3000}] };
}
beforeEach(() => { vi.useFakeTimers({ now }); });
afterEach(() => { vi.useRealTimers(); });

describe("retention cutoffs and account ownership", () => {
  it("uses exact calendar, token, message and derived-note cutoffs while keeping style history", async () => {
    const t = database();
    const id = await t.run(ctx => seedCreator(ctx, "one"));
    const other = await t.run(ctx => seedCreator(ctx, "two"));
    await t.run(async ctx => {
      for (const kind of ["goal","preference","effort","decision","commitment","hesitation","origin","boundary","audience","proud"] as const) {
        await ctx.db.insert("personalRecords", { ...note(id, kind, before-1), active: false });
      }
      await ctx.db.insert("personalRecords", note(id,"style",before-1));
      await ctx.db.insert("personalRecords", note(other,"goal",before));
      for (const delta of [-1,0,1]) {
        await ctx.db.insert("calendarEvents",event(id,calendarBefore+delta,String(delta)));
        await ctx.db.insert("oauthStates",{creatorId:id,token:String(delta),provider:"google",expiresAt:stateBefore+delta,createdAt:stateBefore-10});
        await ctx.db.insert("messages",{creatorId:id,body:String(delta),direction:"in",surface:"web",ts:before+delta});
      }
    });
    expect(await t.mutation(sweep,{})).toEqual({ messages:1,calendarEvents:1,oauthStates:1 });
    expect(await t.run(async ctx => (await ctx.db.query("personalRecords").collect()).map(r=>[r.creatorId,r.kind]))).toEqual([[id,"style"],[other,"goal"]]);
    expect(await t.run(async ctx => (await ctx.db.query("calendarEvents").collect()).map(e=>e.start))).toEqual([calendarBefore,calendarBefore+1]);
    expect(await t.run(async ctx => (await ctx.db.query("oauthStates").collect()).map(e=>e.expiresAt))).toEqual([stateBefore,stateBefore+1]);
    expect(await t.run(async ctx => (await ctx.db.query("messages").collect()).map(m=>m.ts))).toEqual([before,before+1]);
    expect(await t.mutation(sweep,{})).toEqual(noCounts);
    expect(await workers(t)).toEqual([]);
  });

  it("drops stale local availability without revoking a calendar, updating fresh intervals or inferring usage",async()=>{
    const t = database();
    const stale = await t.run(ctx=>seedCreator(ctx,"old",{deviceCalendar:device(now-3*DAY-1)}));
    const fresh = await t.run(ctx=>seedCreator(ctx,"current",{deviceCalendar:device(now-3*DAY)}));
    const none = await t.run(ctx=>seedCreator(ctx,"none"));
    expect(deviceBusyOf({deviceCalendar:device(now-3*DAY-1)},now)).toHaveLength(0);
    expect(deviceBusyOf({deviceCalendar:device(now-3*DAY)},now)).toHaveLength(1);
    await t.mutation(sweep,{});
    const get = async (id:Id<"creators">) => (await t.run(ctx=>ctx.db.get(id)))?.deviceCalendar;
    expect(await get(stale)).toEqual({status:"granted",grant:"fresh-permission",at:now-10*DAY});
    expect(await get(fresh)).toEqual(device(now-3*DAY));
    expect(await get(none)).toBeUndefined();
    expect(await t.run(ctx=>ctx.db.query("pilotUsage").first())).toBeNull();
    await t.run(ctx=>ctx.db.patch(stale,{deviceCalendar:device(now)}));
    await t.mutation(sweep,{queue:"busy",now});
    expect(await get(stale)).toEqual(device(now));
  });

  it("recovers a lost study timer and never retires a newer consent lease or a future expiry",async()=>{
    const t = database();
    const beta = {slot:1,joinedAt:now,adultConfirmedAt:now};
    const owner = await t.run(ctx=>seedCreator(ctx,"member",{beta,plan:{status:"comped",tier:"partner",founding:false},deviceCalendar:device(now)}));
    const app = t.withIdentity({subject:"u_member"});
    expect(await app.mutation(api.account.usage.choose,{owner,revision:0,version:VERSION,enabled:true})).toBe(true);
    const row = await t.run(ctx=>ctx.db.query("pilotUsage").unique());
    const scheduled = (await workers(t)).find(j=>j.name.includes("expire"))!;
    await t.run(ctx=>ctx.scheduler.cancel(scheduled._id));
    // Passing a far-future maintenance timestamp cannot force a live lease to expire.
    await t.mutation(sweep,{queue:"studies",now:now+99*DAY});
    expect((await app.query(api.account.usage.settings,{}))?.enabled).toBe(true);
    expect(await workers(t)).toHaveLength(1);
    vi.setSystemTime(now+STUDY_DAYS*DAY);
    // A backlog can process the creator's availability page first. Clearing
    // stale busy intervals must leave the expired lease for the expiry handler.
    await t.mutation(sweep,{queue:"busy"});
    expect(await t.run(ctx=>ctx.db.get(row!._id))).not.toBeNull();
    await t.mutation(sweep,{});
    expect(await t.run(ctx=>ctx.db.get(row!._id))).toBeNull();
    expect((await app.query(api.account.usage.settings,{}))).toMatchObject({enabled:false,revision:2});
    expect(await app.mutation(api.account.usage.choose,{owner,revision:2,version:VERSION,enabled:true})).toBe(true);
    await t.mutation(internal.account.usage.expire,{id:row!._id});
    await t.mutation(sweep,{});
    expect(await app.query(api.account.usage.settings,{})).toMatchObject({enabled:true,revision:3});
  });
});

describe("bounded retention under load",()=>{
  it("drains three backlogs by indexed age without scanning through thousands of live records, even after the clock advances",async()=>{
    const t = convexTest({schema,modules,transactionLimits:{ documentsRead:460, documentsWritten:230, bytesRead:4_500_000 }});
    const creatorId = await t.run(ctx=>seedCreator(ctx,"scale"));
    // Insert fresh records first and permanent style rows before any expired data.
    // A full-table filter or the previous 500-row batch would exceed this test budget.
    for (let page=0;page<30;page++) {
      await t.run(async ctx=>{
        for(let j=0;j<55;j++){
          const n=page*55+j;
          const old=n>=1050;
          await ctx.db.insert("calendarEvents",event(creatorId,old?calendarBefore-1:calendarBefore,String(n)));
          await ctx.db.insert("oauthStates",{creatorId,token:"mock-"+n,provider:"gmail",expiresAt:old?stateBefore-1:stateBefore,createdAt:stateBefore-10});
          await ctx.db.insert("personalRecords",note(creatorId,old?n%2?"goal":"proud":"style",before-1));
        }
      });
    }
    const first = await t.mutation(sweep,{});
    expect(first.calendarEvents).toBeGreaterThan(0);
    expect(first.calendarEvents).toBeLessThan(300);
    const pending = await workers(t);
    expect(pending.length).toBeGreaterThan(0);
    expect(pending.length).toBeLessThanOrEqual(8);
    expect(pending.every(j=>j.name.includes("retention") && j.state.kind==="pending")).toBe(true);
    vi.setSystemTime(now+4*DAY);
    await drain(t);
    expect((await workers(t)).length).toBeLessThan(30);
    expect(await t.run(async ctx=>(await ctx.db.query("calendarEvents").withIndex("by_start").first())?.start)).toEqual(calendarBefore);
    expect(await t.run(async ctx=>(await ctx.db.query("oauthStates").withIndex("by_expiry").first())?.expiresAt)).toEqual(stateBefore);
    for(const kind of ["goal","proud"] as const)
      expect(await t.run(ctx=>ctx.db.query("personalRecords").withIndex("by_kind_at",q=>q.eq("kind",kind)).first())).toBeNull();
    expect(await t.run(ctx=>ctx.db.query("personalRecords").withIndex("by_kind_at",q=>q.eq("kind","style")).first())).not.toBeNull();
    expect(await t.mutation(sweep,{now})).toEqual(noCounts);
  },30000);

  it("clears full device snapshots in pages and rechecks a concurrent refresh before the next page",async()=>{
    const t=database();
    const busy=Array.from({length:150},(_,n)=>({s:now+n*3_600_000,e:now+n*3_600_000+60_000}));
    let last:Id<"creators"> | undefined;
    for(let page=0;page<10;page++) {
      last=await t.run(async ctx=>{
        let id:Id<"creators"> | undefined;
        for(let i=0;i<25;i++) id=await seedCreator(ctx,"snapshot-"+page+"-"+i,{
          deviceCalendar:{...device(now-4*DAY+page*25+i),busy},
        });
        return id!;
      });
    }
    const refreshed=last!;
    await t.mutation(sweep,{});
    expect((await workers(t)).some(j=>j.name.includes("retention"))).toBe(true);
    expect((await t.run(ctx=>ctx.db.get(refreshed)))?.deviceCalendar?.busy).toHaveLength(150);
    await t.run(ctx=>ctx.db.patch(refreshed,{deviceCalendar:device(now)}));
    await drain(t);
    const active=await t.run(ctx=>ctx.db.query("creators").withIndex("by_device_busy_at",q=>q.gt("deviceCalendar.busyAt",undefined)).take(2));
    expect(active.map(c=>c._id)).toEqual([refreshed]);
    expect(active[0].deviceCalendar).toEqual(device(now));
    expect(await t.run(async ctx=>(await ctx.db.query("schedule").collect()).length)).toBe(250);
  },20000);

  it("bounds unusually large notes by bytes and keeps draining when a page is much smaller than the row cap",async()=>{
    const t=convexTest({schema,modules,transactionLimits:{bytesRead:4_000_000,bytesWritten:4_000_000}});
    const id=await t.run(ctx=>seedCreator(ctx,"large"));
    for(let i=0;i<14;i++) await t.run(ctx=>ctx.db.insert("personalRecords",{
      ...note(id,"origin",before-2),text:"a".repeat(380_000),
    }));
    await t.mutation(sweep,{});
    expect(await t.run(ctx=>ctx.db.query("personalRecords").first())).not.toBeNull();
    await drain(t);
    expect(await t.run(ctx=>ctx.db.query("personalRecords").first())).toBeNull();
  });

  it("keeps the parent and its file until the final receipt, then resumes from a canceled page and preserves another account",async()=>{
    const t=convexTest({schema,modules,transactionLimits:{documentsRead:460,documentsWritten:230}});
    const creatorId=await t.run(ctx=>seedCreator(ctx,"outgoing"));
    const other=await t.run(ctx=>seedCreator(ctx,"remaining"));
    const fileId=await t.run(ctx=>ctx.storage.store(new Blob(["expired media"])));
    const old=await t.run(ctx=>ctx.db.insert("messages",{
      creatorId,ts:before-1,surface:"imessage",direction:"out",body:"outgoing",fileId,
    }));
    const current=await t.run(ctx=>ctx.db.insert("messages",{
      creatorId:other,ts:before,surface:"imessage",direction:"out",body:"remaining",
    }));
    const survivor=await t.run(ctx=>ctx.db.insert("phoneReceipts",{creatorId:other,messageId:current,vendorId:"survives",chatId:"other"}));
    for(let page=0;page<6;page++) await t.run(async ctx=>{
      for(let n=0;n<100;n++) await ctx.db.insert("phoneReceipts",{creatorId,messageId:old,vendorId:page+"-"+n,chatId:"same"});
    });
    const findReceipt=()=>t.run(ctx=>ctx.db.query("phoneReceipts").withIndex("by_message",q=>q.eq("messageId",old)).first());
    expect((await t.mutation(sweep,{})).messages).toBe(0);
    expect(await findReceipt()).not.toBeNull();
    expect(await t.run(ctx=>ctx.db.get(old))).not.toBeNull();
    expect(await t.run(ctx=>ctx.db.system.get(fileId))).not.toBeNull();
    const jobs=await workers(t);
    expect(jobs).toHaveLength(1);
    await t.run(ctx=>ctx.scheduler.cancel(jobs[0]._id));
    await t.mutation(sweep,{});
    await drain(t);
    expect(await findReceipt()).toBeNull();
    expect(await t.run(ctx=>ctx.db.get(old))).toBeNull();
    expect(await t.run(ctx=>ctx.db.system.get(fileId))).toBeNull();
    expect(await t.run(ctx=>ctx.db.get(current))).not.toBeNull();
    expect(await t.run(ctx=>ctx.db.get(survivor))).not.toBeNull();
  });
});

describe("retention of uploaded media",()=>{
  it("does not lose the only storage reference if deletion fails, then recovers on retry",async()=>{
    const t = database();
    const creatorId = await t.run(ctx=>seedCreator(ctx,"file"));
    const fileId = await t.run(ctx=>ctx.storage.store(new Blob(["audio"])));
    const messageId = await t.run(ctx=>ctx.db.insert("messages",{
      creatorId,fileId,fileMime:"audio/m4a",ts:before-1,surface:"imessage",direction:"in",body:"voice note",
    }));
    // Inject the storage failure at the in-memory Convex syscall boundary so
    // both the retention transaction and its real rollback run in this test.
    const runtime = (globalThis as unknown as { Convex:{asyncSyscall(op:string, input:string):Promise<string>} }).Convex;
    vi.stubGlobal("Convex",Object.create(runtime,{
      asyncSyscall:{value: async (name:string,input:string)=>{
        if(name==="1.0/storageDelete") throw Error("temporary storage failure");
        return runtime.asyncSyscall(name,input);
      }},
    }));
    try {
      await expect(t.mutation(sweep,{})).rejects.toThrow("temporary storage failure");
    } finally {
      vi.unstubAllGlobals();
    }
    expect((await t.run(ctx=>ctx.db.get(messageId)))?.fileId).toBe(fileId);
    expect(await t.run(ctx=>ctx.db.system.get(fileId))).not.toBeNull();
    expect((await t.mutation(sweep,{})).messages).toBe(1);
    expect(await t.run(ctx=>ctx.db.system.get(fileId))).toBeNull();
    expect(await t.run(ctx=>ctx.db.get(messageId))).toBeNull();
  });

  it("handles a deleted blob, duplicate media references and overlapping sweeps without deleting project art or live uploads",async()=>{
    const t=database();
    const creatorId=await t.run(ctx=>seedCreator(ctx,"duplicates"));
    const files: Id<"_storage">[]=[];
    for (const body of ["old clip","gone already","project art","live upload"]) files.push(await t.run(ctx=>ctx.storage.store(new Blob([body]))));
    const [video,missing,frame,live]=files;
    const base = { creatorId,surface:"imessage" as const,direction:"in" as const,body:"keep my chat",ts:now-DAY };
    const draft = await t.run(ctx=>ctx.db.insert("messages",{
      ...base,fileId:video,fileMime:"video/mp4",fileUniqueId:"private",draftExpiresAt:now,
      draftLease:now+1000,draftWatch:{card:{private:"only stored while active"},beats:[]},
    }));
    await t.run(async ctx=>{
      await ctx.storage.delete(missing);
      await ctx.db.insert("messages",{...base,fileId:missing,draftExpiresAt:now-1});
      await ctx.db.insert("messages",{...base,fileId:video,ts:before-1,frames:[{storageId:frame,caption:"idea sketch"}]});
      await ctx.db.insert("messages",{...base,fileId:live,draftExpiresAt:now+1});
      await ctx.db.insert("finishes",{creatorId,messageId:draft,card:{},captions:[],sounds:[],lookups:[],createdAt:now-DAY,expiresAt:now});
      await ctx.db.insert("finishes",{creatorId,messageId:draft,card:{},captions:[],sounds:[],lookups:[],createdAt:now,expiresAt:now+1});
    });
    const pages=await Promise.all([t.mutation(sweep,{}),t.mutation(sweep,{})]);
    expect(pages.reduce((n,c)=>n+c.messages,0)).toBe(1);
    const kept=await t.run(ctx=>ctx.db.get(draft));
    expect(kept?.body).toBe("keep my chat");
    for(const key of ["fileId","fileUniqueId","draftExpiresAt","draftWatch","draftLease"])expect(kept).not.toHaveProperty(key);
    expect(await t.run(async ctx=>(await ctx.db.query("finishes").unique())?.expiresAt)).toBe(now+1);
    expect(await t.run(async ctx=>(await ctx.db.system.query("_storage").collect()).map(f=>f._id))).toEqual([frame,live]);
    expect(await t.mutation(internal.agent.draftGuide.cache,{creatorId,messageId:draft,fileId:video,card:{},beats:[]})).toBe(false);
  });

  it("limits each media page, invalidates late downloads, and purges all old drafts with no loss of conversation",async()=>{
    const t=database();
    const creatorId=await t.run(ctx=>seedCreator(ctx,"uploads",{channel:{paired:true,kind:"imessage"}}));
    for(let n=0;n<69;n++) await t.run(async ctx=>{
      const fileId=await ctx.storage.store(new Blob(["draft "+n]));
      await ctx.db.insert("messages",{creatorId,fileId,draftExpiresAt:now,ts:now-7*DAY,direction:"in",surface:"imessage",body:"context"});
    });
    const slot=await t.run(ctx=>ctx.db.insert("messages",{creatorId,ts:now-7*DAY,body:"reserved",
      direction:"in",surface:"imessage",draftExpiresAt:now,draftIncomingUntil:now-1,draftIssue:"download"}));
    const count=()=>t.run(async ctx=>(await ctx.db.system.query("_storage").collect()).length);
    await t.mutation(sweep,{});
    const left=await count();
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThan(69);
    await drain(t);
    expect(await count()).toBe(0);
    const fileId=await t.run(ctx=>ctx.storage.store(new Blob(["late result"])));
    expect(await t.mutation(internal.core.videoBatch.complete,{messageId:slot,fileId,tooBig:false})).toBe(false);
    expect(await count()).toBe(0);
    expect((await t.run(ctx=>ctx.db.query("messages").collect())).every(m=>m.body && !m.fileId &&
      !m.draftIncomingUntil && !m.draftIssue && !m.draftExpiresAt)).toBe(true);
    expect(await t.run(async ctx=>(await ctx.db.query("messages").collect()).length)).toBe(70);
  });
});
