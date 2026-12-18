import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "../_generated/api";
import schema from "../schema";
import { modules } from "../../tests/_modules";
import { listPhoneNumbers } from "../integrations/linq/client";

const operator = {subject:"user_operator",issuer:"https://auth.example.test"};
const number = "+15550101010";
const base = "https://api.linqapp.com/api/partner";
const make = () => convexTest(schema,modules);
const row = {
  phone_number:number, line_status:"ACTIVE",
  reputation:{state:"NEEDS_ATTENTION",status:"HEALTHY",
    reason_codes:["volume_spike","private",number,"new_conversation_rate","volume_spike"]},
};
const response = (rows: unknown[]) => Response.json({phone_numbers:rows});
const directory = vi.fn(async () => response([row]));
beforeEach(()=>{
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026,11,11,10));
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN",operator.issuer);
  vi.stubEnv("MAYA_OPERATOR_SUBJECTS",operator.subject);
  vi.stubEnv("LINQ_API_KEY","fake-fixture");
  vi.stubEnv("LINQ_LINE_NUMBER",number);
  vi.stubEnv("LINQ_BASE_URL",undefined);
  directory.mockReset().mockImplementation(async()=>response([row]));
  vi.stubGlobal("fetch",directory);
});
afterEach(()=>{
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("operator line check",()=>{
  it("rejects other sessions, untrusted destinations and a missing line before any request", async()=>{
    const t=make();
    for (const client of [t,t.withIdentity({...operator,issuer:"https://other.example"}),
      t.withIdentity({...operator,subject:"user_someone"})]) {
      expect(await client.action(api.ops.checkPhone,{})).toBeNull();
      expect(await client.query(api.ops.status,{})).toBeNull();
    }
    const ops=t.withIdentity(operator);
    vi.stubEnv("LINQ_BASE_URL","https://example.invalid");
    expect(await ops.action(api.ops.checkPhone,{})).toBe("unavailable");
    vi.stubEnv("LINQ_BASE_URL",undefined);
    vi.stubEnv("LINQ_LINE_NUMBER","not a phone number");
    expect((await ops.query(api.ops.status,{}))?.phone.level).toBe("unconfigured");
    expect(await ops.action(api.ops.checkPhone,{})).toBe("unavailable");
    expect(directory).not.toHaveBeenCalled();
  });

  it("shares one GET across operators, stores the warning for dispatch and exposes only known reasons",async()=>{
    const t=make(),ops=t.withIdentity(operator);
    expect((await ops.query(api.ops.status,{}))?.phone.level).toBe("unknown");
    expect(directory).not.toHaveBeenCalled();
    directory.mockImplementation(async()=>response([row,{...row,phone_number:"+15550101011",line_status:"FLAGGED"}]));
    const checks=await Promise.all(Array.from({length:8},()=>ops.action(api.ops.checkPhone,{})));
    expect(checks.filter(x=>x==="updated")).toHaveLength(1);
    expect(directory).toHaveBeenCalledTimes(1);
    expect(directory).toHaveBeenCalledWith(base+"/v3/phone_numbers",expect.objectContaining({method:"GET",redirect:"error"}));
    const report=await ops.query(api.ops.status,{});
    expect(report?.phone).toEqual({level:"attention",reasons:["volume_spike","new_conversation_rate"],
      observedAt:Date.now(),failed:false});
    for (const text of ["private",number,"+15550101011","fake-fixture"]) expect(JSON.stringify(report)).not.toContain(text);
    const saved=await t.run(ctx=>ctx.db.query("syncState").withIndex("by_key",q=>q.eq("key","linq:line:"+number)).unique());
    expect(JSON.parse(saved!.value)).toMatchObject({status:"ACTIVE",reputation:"AT_RISK"});
    vi.setSystemTime(Date.now()+899_999);
    expect(await ops.action(api.ops.checkPhone,{})).toBe("cached");
    vi.setSystemTime(Date.now()+1);
    directory.mockImplementationOnce(async()=>response([{...row,reputation:{state:"WATCH"}}]));
    expect(await ops.action(api.ops.checkPhone,{})).toBe("updated");
    expect((await ops.query(api.ops.status,{}))?.phone.level).toBe("watch");
    expect(directory).toHaveBeenCalledTimes(2);
  });

  it("preserves a Watch advisory on a status-only webhook and clears it on a healthy update", async()=>{
    const t=make(),ops=t.withIdentity(operator),line=internal.imessage.linqEvents.line;
    await t.mutation(line,{phoneNumber:number,status:"ACTIVE",reputation:"HEALTHY",
      watch:true,reasons:["volume_spike","untrusted"]});
    await t.mutation(line,{phoneNumber:number,status:"ACTIVE",watch:false,reasons:[]});
    expect((await ops.query(api.ops.status,{}))?.phone).toMatchObject({level:"watch",reasons:["volume_spike"]});
    await t.mutation(line,{phoneNumber:number,reputation:"HEALTHY"});
    expect((await ops.query(api.ops.status,{}))?.phone).toMatchObject({level:"healthy",reasons:[]});
  });

  it("keeps a newer line webhook when a previous directory read returns late",async()=>{
    const t=make(),ops=t.withIdentity(operator);
    const started=await t.mutation(internal.ops.claimPhone,{});
    vi.setSystemTime(Date.now()+10);
    await t.mutation(internal.imessage.linqEvents.line,{phoneNumber:number,status:"FLAGGED"});
    await t.mutation(internal.ops.finishPhone,{started:started!,results:[{number,status:"ACTIVE",reputation:"HEALTHY",watch:false,reasons:[]}]});
    expect((await ops.query(api.ops.status,{}))?.phone.level).toBe("limited");
    expect(await t.mutation(internal.ops.finishPhone,{started:started!,results:[]})).toBe(false);
  });

  it("never clears warnings on a missing, duplicate, malformed or failed result",async()=>{
    const ops=make().withIdentity(operator);
    expect(await ops.action(api.ops.checkPhone,{})).toBe("updated");
    vi.setSystemTime(Date.now()+900_000);
    for (const invalid of [[],[row,row],[null],[{...row,reputation:{state:"unknown"}}]]) {
      directory.mockImplementationOnce(async()=>response(invalid));
      expect(await ops.action(api.ops.checkPhone,{})).toBe("unavailable");
      expect(await ops.action(api.ops.checkPhone,{})).toBe("cached");
      expect((await ops.query(api.ops.status,{}))?.phone).toMatchObject({level:"attention",failed:true});
      vi.setSystemTime(Date.now()+60_000);
    }
    directory.mockRejectedValueOnce(new Error("private provider note"));
    expect(await ops.action(api.ops.checkPhone,{})).toBe("unavailable");
    const status=await ops.query(api.ops.status,{});
    expect(status?.phone.level).toBe("attention");
    expect(JSON.stringify(status)).not.toContain("private");
  });

  it("prefers operational status plus modern reputation, with a legacy fallback",async()=>{
    directory.mockImplementationOnce(async()=>response([
      {...row,line_status:"FLAGGED",status:"ACTIVE",reputation:{state:"DELIVERY_LIMITED",status:"HEALTHY"}},
      {number,status:"ACTIVE",reputation:"AT_RISK"},
    ]));
    const result=await listPhoneNumbers({apiKey:"fake",baseUrl:base});
    expect(result).toMatchObject({ok:true,lines:[
      {status:"FLAGGED",reputation:"CRITICAL"}, {status:"ACTIVE",reputation:"AT_RISK"},
    ]});
  });
});
