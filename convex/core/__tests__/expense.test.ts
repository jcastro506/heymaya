import { afterEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../../schema";
import { internal } from "../../_generated/api";
import { modules } from "../../../tests/_modules";
import { seedCreator } from "../../../tests/lib/creatorRow";
import { unpriced } from "../costs";
import { callOpenRouter } from "../../integrations/openrouter/client";
import { budgetFor } from "../llm";

afterEach(()=>vi.unstubAllGlobals());
const now = Date.UTC(2026, 11, 17, 2);
const read = internal.reads.cache;
const event = { vendor:"openrouter", resource:"test",purpose:"creator_brief",promptTokens:30, completionTokens:10,now } as const;
const scope = { kind:"account.posts", key:"account.posts:public" };

describe("an honest price for a task", () => {
  it("marks unknown costs, distinguishes a real zero, and counts the initial watch separately", async () => {
    const t = convexTest(schema,modules);
    const creatorId = await t.run(ctx=>seedCreator(ctx,"first",{timezone:"America/New_York",
      beta:{slot:1,joinedAt:now,adultConfirmedAt:now}}));
    const log = internal.core.costs.record;
    await t.mutation(log,{...event,creatorId,succeeded:false,failureKind:"timeout"});
    await t.mutation(log,{...event,creatorId,costUsd:0});
    await t.mutation(log,{...event,creatorId,vendor:"gemini",purpose:"watch_own",costUsd:0.013,costSource:"endpoint_table"});
    await t.mutation(log,{...event,creatorId,vendor:"gemini",purpose:"watch_draft",costUsd:0.02,costSource:"endpoint_table"});
    const rows=await t.run(ctx=>ctx.db.query("costEvents").collect());
    expect(rows.map(unpriced)).toEqual([true,false,false,false]);
    expect(rows[0]).toMatchObject({cohort:"pilot",unit:"tokens",costSource:"unknown",promptTokens:30,completionTokens:10});
    expect(unpriced({costSource:"vendor_reported",costUsd:0})).toBe(true);
    expect(await t.query(internal.core.budgets.today,{creatorId,now})).toMatchObject({
      day:"2026-12-16",watches:1,onboardingWatches:1,writerTokens:80,spentUsd:.033,
    });
  });
  it("records even a paid bad payload, and only spends the first reader's budget once", async () => {
    const t = convexTest(schema,modules);
    const creatorId = await t.run(ctx=>seedCreator(ctx,"first"));
    const price = { credits:1,costUsd:.00188,costSource:"endpoint_table",creatorId } as const;
    const claim = await t.mutation(read.claim,{...scope,now,params:{}});
    if (!claim.claimed) throw Error("missing claim");
    await t.mutation(read.store,{...scope,token:claim.token,now,ttlMs:100,value:[],...price,environment:"test"});
    expect(await t.mutation(read.claim,{...scope,params:{},now:now+1})).toMatchObject({claimed:false,state:"fresh"});
    const refresh = await t.mutation(read.claim,{...scope,params:{},now:now+110});
    if (!refresh.claimed) throw Error("missing refresh");
    await t.mutation(read.fail,{...scope,token:refresh.token,now:now+111,error:"bad response",charge:price});
    expect(await t.query(internal.core.budgets.today,{creatorId,now})).toMatchObject({marginalCredits:2,spentUsd:.00376});
    const rows = await t.run(ctx=>ctx.db.query("costEvents").collect());
    expect(rows.map(r=>[r.cohort,r.unit,r.succeeded])).toEqual([["member","credits",true],["member","credits",false]]);
  });
  it("keeps shared work, test personas and a late result after erasure out of member metrics",async()=>{
    const t = convexTest(schema,modules);
    const creatorId = await t.run(ctx=>seedCreator(ctx,"sample",{clerkUserId:"eval:sample"}));
    const log = internal.core.costs.record;
    await t.mutation(log,{...event,creatorId,costUsd:.01});
    await t.mutation(log,{...event,costUsd:.01});
    await t.run(async ctx=>{
      await ctx.db.delete(creatorId);
      for (const row of await ctx.db.query("budgets").collect()) await ctx.db.delete(row._id);
    });
    await t.mutation(log,{...event,creatorId,costUsd:.01});
    const rows=await t.run(ctx=>ctx.db.query("costEvents").collect());
    expect(rows.map(r=>r.cohort)).toEqual(["sample","shared","unassigned"]);
    expect(rows[2].creatorId).toBeUndefined();
    expect(await t.run(ctx=>ctx.db.query("budgets").collect())).toEqual([]);
  });
  it("keeps the same provider data limits on fallbacks and rejects redirects",async()=>{
    const call = vi.fn<typeof fetch>(async () => Response.json({ choices:[] }));
    vi.stubGlobal("fetch",call);
    for (const model of ["google/gemini-3.7-flash","z-ai/glm-5.3-flash","openai/gpt-oss-120b"]) {
      await callOpenRouter({model,apiKey:"fictional",messages:[]});
      const request=call.mock.calls.at(-1)![1]!;
      expect(request.redirect).toBe("error");
      expect(JSON.parse(String(request.body)).provider).toEqual({data_collection:"deny",zdr:true});
    }
  });
  it.each(["length","stop"])("keeps billed usage on incomplete results (%s)",async(reason)=>{
    vi.stubGlobal("fetch",async()=>Response.json({
      choices:[{finish_reason:reason,message:{content:reason==="length"?'{"ideas":[':""}}],
      usage:{prompt_tokens:60,completion_tokens:70,cost:.005},
    }));
    const res=await callOpenRouter({model:"test",apiKey:"fictional",messages:[]});
    expect(res).toMatchObject({ok:false,usage:{costUsd:.005,promptTokens:60,completionTokens:70}});
    expect(budgetFor("anthropic/claude-haiku-5.5",1580)).toBeGreaterThan(1580);
  });
});
