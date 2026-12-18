import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {convexTest} from "convex-test";
import {api, internal} from "../_generated/api";
import schema from "../schema";
import {modules} from "../../tests/_modules";
import {seedCreator} from "../../tests/lib/creatorRow";
import {accumulator, bounds, budgetUsd, DAY} from "../core/opsReport";
import type {Doc, Id} from "../_generated/dataModel";
import {readFileSync} from "node:fs";

const make = () => convexTest(schema, modules);
const operator = {subject:"user_operator", issuer:"https://auth.example.test"};
const midnight = Math.floor(Date.now()/DAY)*DAY;
const expense = (creatorId?: Id<"creators">, change: Partial<Doc<"costEvents">> = {}) => ({
  at:midnight - 1, environment:"test", creatorId, cohort: creatorId ? "pilot" as const : "shared" as const,
  vendor:"gemini" as const, kind:"private@example.com", failureKind:"person wrote something",
  unit:"tokens" as const, units:30, succeeded:true, latencyMs:400, costSource:"tier_table" as const, costUsd:.02,
  ...change,
});
const discovery = (cached:number, upstream:number, grouped:number, job="sampler") => ({
  at:midnight-1, vendor:"scrapecreators", check:"read", ok:true,
  detail:{job,firstError:"private@example.com",counts:{requested:cached+upstream+1,
    successful:cached+upstream,subscriptions:cached+upstream+grouped,cached,upstream}},
});

beforeEach(() => {
  vi.stubEnv("MAYA_OPERATOR_SUBJECTS","user_ops, user_operator");
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN",operator.issuer + "/");
  vi.stubEnv("ENVIRONMENT_NAME","test");
  vi.stubEnv("MAYA_LEDGER_DAILY_USD","10");
  vi.stubEnv("SCRAPE_FIXTURES",undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe("operator reporting", () => {
  it("fails closed for a missing or unrelated identity, missing configuration and retired credentials", async () => {
    const t = make();
    vi.stubEnv("OPS_TOKEN","retired");
    for (const unauth of [t, t.withIdentity({...operator, issuer:"https://wrong.example.test"}),
      t.withIdentity({...operator, subject:"user_op", email:"user_operator"})]) {
      expect(await unauth.query(api.ops.status,{})).toBeNull();
      expect(await unauth.action(api.ops.report,{period:"yesterday"})).toBeNull();
    }
    const ops = t.withIdentity(operator);
    expect(await ops.query(api.ops.status,{})).toMatchObject({source:"test"});
    vi.stubEnv("MAYA_OPERATOR_SUBJECTS","*,  ,");
    expect(await ops.query(api.ops.status,{})).toBeNull();
    for (const file of ["app/ops/page.tsx","app/ops/taste/page.tsx","convex/ops.ts","convex/eval/run.ts","convex/eval/ideaTaste.ts"])
      expect(readFileSync(file,"utf8")).not.toMatch(/OPS_TOKEN|sessionStorage|ops_token|window\.location/);
  });

  it("separates the three fixed UTC windows and has no caller-provided dates", () => {
    expect(bounds("week",midnight+123)).toEqual({start:midnight-7*DAY,end:midnight,days:7});
    expect(bounds("yesterday",midnight+123)).toEqual({start:midnight-DAY,end:midnight,days:1});
    expect(bounds("today",midnight+123)).toEqual({start:midnight,end:midnight+123,days:1});
    for (const invalid of ["",undefined,"-5","0","Infinity","NaN"]) expect(budgetUsd(invalid)).toBeNull();
    expect(accumulator().result(false,10,1).budget).toBe("unknown");
  });

  it("continues past a full page, buckets latency, separates estimates, missing costs and genuine zeros", async () => {
    const t = make();
    const people = await t.run(async ctx => {
      const ids=[];
      for (let i=0; i<5; i++) ids.push(await seedCreator(ctx, "private-name-" + i));
      for (let i=0; i<500; i++) await ctx.db.insert("costEvents", expense(ids[i%5], {succeeded:i>=25}));
      await ctx.db.insert("costEvents",expense(undefined,{costSource:"vendor_reported",costUsd:0,latencyMs:150000}));
      await ctx.db.insert("costEvents",expense(undefined,{costSource:"unknown",costUsd:0,succeeded:undefined}));
      await ctx.db.insert("costEvents",expense(undefined,{costSource:"vendor_reported",costUsd:.5}));
      await ctx.db.insert("costEvents",expense(undefined,{costSource:"vendor_reported",vendor:"scrapecreators",unit:"credits",units:1,costUsd:.00188}));
      await ctx.db.insert("costEvents",expense(undefined,{cohort:undefined,costUsd:0}));
      await ctx.db.insert("costEvents",expense(undefined,{at:midnight,costUsd:99}));
      await ctx.db.insert("costEvents",expense(undefined,{environment:"staging",costUsd:99}));
      return ids;
    });
    const result = await t.withIdentity(operator).action(api.ops.report,{period:"yesterday"});
    expect(result).toMatchObject({complete:true, budget:"reached", limitUsd:10, breakdowns:true, excludedOtherEnvironments:true,
      totals:{events:505, outcomes:504, failed:25, reportedUsd:.5, estimatedUsd:10.00188, credits:1, unpriced:2, p95Ms:500}});
    expect(result?.vendors.map(v=>v.vendor)).toEqual(["gemini","scrapecreators"]);
    for (const fragment of ["example.com","private-name","person wrote",...people])
      expect(JSON.stringify(result)).not.toContain(fragment);
  });

  it("withholds both breakdowns when one would reveal a tiny group by subtraction", async () => {
    const t = make();
    await t.run(async ctx => {
      for(let i=0; i<6; i++) {
        const id = await seedCreator(ctx,"pilot" + i);
        await ctx.db.insert("costEvents",expense(id,{cohort:i ? "pilot":"member",vendor:i?"gemini":"groq"}));
      }
    });
    expect(await t.withIdentity(operator).action(api.ops.report,{period:"week"}))
      .toMatchObject({breakdowns:false, groups:[],vendors:[], totals:{events:6}});
  });

  it("hides a small intersection of two large groups, regardless of repeat expenses",async()=>{
    const t = make();
    const pilot = await t.run(async ctx=>{
      const ids:Id<"creators">[] = [];
      for (let i=0;i<5;i++) {
        const p = await seedCreator(ctx,"pilot"+i);
        const m = await seedCreator(ctx,"member"+i);
        ids.push(p);
        await ctx.db.insert("costEvents",expense(p));
        await ctx.db.insert("costEvents",expense(m,{vendor:"groq",cohort:"member"}));
      }
      for (let i=0;i<6;i++) await ctx.db.insert("costEvents",expense(ids[0],{vendor:"groq"}));
      return ids;
    });
    const view = () => t.withIdentity(operator).action(api.ops.report,{period:"yesterday"});
    expect(await view()).toMatchObject({breakdowns:false,groups:[],vendors:[],purposes:[],totals:{events:16}});
    await t.run(async ctx=>{
      for (const p of pilot.slice(1)) await ctx.db.insert("costEvents",expense(p,{vendor:"groq"}));
    });
    const shown = await view();
    expect(shown).toMatchObject({breakdowns:true,totals:{events:20}});
    expect(shown?.vendors).toHaveLength(2);
    expect(shown?.groups).toHaveLength(2);
    for (const id of pilot) expect(JSON.stringify(shown)).not.toContain(id);
  });

  it("combines only scheduled public discovery across pages of the last complete week",async()=>{
    const t = make();
    await t.run(async ctx=>{
      const other = discovery(10,10,10);
      await ctx.db.insert("vendorHealth",{...discovery(3,2,5),at:midnight-7*DAY});
      await ctx.db.insert("vendorHealth",{...other,at:midnight-7*DAY-1});
      await ctx.db.insert("vendorHealth",{...other,at:midnight});
      await ctx.db.insert("vendorHealth",{...other,check:"read:creator"});
      await ctx.db.insert("vendorHealth",{...other,detail:{...other.detail,creatorId:"private-owner"}});
      await ctx.db.insert("vendorHealth",{...other,check:"drill:read"});
      await ctx.db.insert("vendorHealth",discovery(10,10,10,"other"));
      for (let i=0;i<500;i++) await ctx.db.insert("vendorHealth",{...other,check:"balance",at:midnight-1000-i});
      await ctx.db.insert("vendorHealth",discovery(3,9,10,"sweep"));
    });
    const ops = t.withIdentity(operator);
    const view = () => ops.action(api.ops.report,{period:"week"});
    const summary = await view();
    expect(summary?.discovery).toEqual({successful:17,cached:6,upstream:11,subscriptions:32});
    expect(JSON.stringify(summary)).not.toMatch(/example|owner|sampler|sweep|firstError/);
    expect((await ops.action(api.ops.report,{period:"yesterday"}))?.discovery).toBeNull();
    vi.stubEnv("SCRAPE_FIXTURES","spec");
    expect((await view())?.discovery).toBeNull();
    vi.stubEnv("SCRAPE_FIXTURES",undefined);
    await t.run(ctx=>ctx.db.insert("costEvents",expense(undefined,{environment:"other"})));
    expect(await view()).toMatchObject({excludedOtherEnvironments:true,discovery:null});
  });

  it.each([[4,10,5],[10,4,5],[10,10,4],[0,9,0]])("withholds sparse read counts and remainders (%i, %i, %i)",async(cached,upstream,grouped)=>{
    const t = make();
    await t.run(ctx=>ctx.db.insert("vendorHealth",discovery(cached,upstream,grouped)));
    expect((await t.withIdentity(operator).action(api.ops.report,{period:"week"}))?.discovery).toBeNull();
  });

  it("keeps zero distinct from missing and skips inconsistent or partial discovery without losing billing totals",async()=>{
    const t = make();
    const view = () => t.withIdentity(operator).action(api.ops.report,{period:"week"});
    await t.run(async ctx=>{
      await ctx.db.insert("costEvents",expense());
      await ctx.db.insert("vendorHealth",{...discovery(0,10,0),at:midnight-3000});
    });
    expect((await view())?.discovery).toEqual({successful:10,cached:0,upstream:10,subscriptions:10});
    const bad = discovery(10,10,0);
    bad.detail.counts.cached = 100;
    const malformed = await t.run(ctx=>ctx.db.insert("vendorHealth",bad));
    expect((await view())?.discovery).toBeNull();
    await t.run(async ctx=>{
      await ctx.db.delete(malformed);
      for (let i=1;i<=2000;i++) await ctx.db.insert("vendorHealth",{vendor:"scrapecreators",check:"balance",at:midnight-i,ok:true});
    });
    expect(await view()).toMatchObject({complete:true,discovery:null,totals:{events:1,knownUsd:.02}});
  });

  it("excludes customer conversations and identifiers from quality evaluation",async () => {
    const t = make();
    const id=await t.run(async ctx => {
      const creatorId = await seedCreator(ctx,"member",{clerkUserId:"user_real"});
      await ctx.db.insert("messages",{creatorId, direction:"out", surface:"telegram", body:"private", ts:Date.now(), kind:"reply", dedupeKey:"private"});
      return await ctx.db.insert("evalRuns",{creatorId,suite:"recent",text:"private",skill:"opinion",checks:[],pass:false,at:Date.now()});
    });
    expect(await t.query(internal.eval.run.recentOutbound,{since:midnight})).toHaveLength(0);
    expect(await t.query(internal.eval.run.report,{})).toMatchObject({recent:[],worst:[]});
    expect(await t.mutation(internal.eval.run.label,{evalRunId:id,label:"bad",reason:"x"})).toEqual({ok:false});
    expect(readFileSync("convex/crons.ts","utf8")).not.toContain("internal.eval.run.recent");
  });
});
