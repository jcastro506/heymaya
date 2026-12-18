/** Like eval/draftStudio, inspect the actual saved beats, guides, replies
 * and ledger. Here the synthetic delivery and storage stay in memory. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { convexTest } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";
import schema from "../../../convex/schema";
import { api, internal } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { signWebhook } from "../../../convex/integrations/linq/client";
import { durationSeconds } from "../../../convex/lib/cutList";
import { modules } from "../../_modules";
import { seedCreator } from "../../lib/creatorRow";
import { makeFixtures } from "../../../scripts/beta/drafts/fixtures.mjs";
import { ASK, MORE, attachment, boundary, type Approved } from "./provider";
import { assess } from "./rubric";

const NOW = Date.UTC(2026, 11, 10, 15), PHONE = "+12025550168";

function approved(): Approved {
  const { STUDIO_GOOGLE, STUDIO_ROUTER } = process.env;
  if (!STUDIO_GOOGLE || !STUDIO_ROUTER) throw Error("Live keys missing");
  delete process.env.STUDIO_GOOGLE;
  delete process.env.STUDIO_ROUTER;
  const native = globalThis.fetch;
  return async (vendor, url, body) => native(url, {
    method:"POST", redirect:"error", signal: AbortSignal.timeout(45_000),
    headers: vendor==="google"
      ? {"content-type":"application/json","x-goog-api-key":STUDIO_GOOGLE}
      : {"content-type":"application/json",Authorization:"Bearer "+STUDIO_ROUTER},
    body,
  });
}

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("reviews an out-of-order album, resists replay and reuses the watch for one more question", async () => {
  const mode = process.env.STUDIO_MODE, out = process.env.STUDIO_OUT;
  if ((mode!=="offline" && mode!=="live") || !out) throw Error("Run node scripts/beta/drafts/run.mjs");
  const send = mode==="live" ? approved() : undefined;
  const takes = await makeFixtures(out);
  for (const take of takes) expect(durationSeconds(new Uint8Array(take.video).buffer)).toBe(8);
  const io = boundary(takes, send);
  vi.stubGlobal("fetch",io.fetch);
  vi.useFakeTimers({now:NOW});
  const secret = "whsec_"+btoa("signed-original-draft-album");
  for (const [key,value] of Object.entries({
    ENVIRONMENT_NAME:"local", EVAL_FAKES:"1", MODEL_FAKE:"0", LINQ_WEBHOOK_SECRET:secret,
    GOOGLE_API_KEY:"isolated", OPENROUTER_API_KEY:"isolated", LINQ_API_KEY:"", CLAW_API_KEY:"",
    PART_GAP_SCALE:"0", BURST_SETTLE_SCALE:"1",
  })) vi.stubEnv(key,value);

  const t = convexTest(schema, modules);
  const joined = NOW-10*86_400_000;
  const creatorId = await t.run(ctx=>seedCreator(ctx,"studio",{
    createdAt:joined, handles:{}, phone:PHONE, niche:"stop motion", channel:{kind:"imessage",paired:true,pairedAt:joined},
    plan:{status:"comped",founding:false,tier:"partner"}, beta:{slot:1,joinedAt:joined,adultConfirmedAt:joined}, aiSharing:{enabled:true,version:1,revision:1,updatedAt:joined},
    attentionPace:"asked", phoneVerifiedAt:joined, messageConsentAt:joined,
  }));
  const app = t.withIdentity({subject:"u_studio"});
  const body = JSON.stringify({event_type:"message.received",event_id:"event",data:{
    chat:{id:"studio",is_group:false},id:"batch",direction:"inbound",sender_handle:{handle:PHONE},sent_at:new Date(NOW).toISOString(),
    parts:[{type:"text",value:ASK},...[1,2,3,4].map(n=>({type:"media",url:attachment(n),mime_type:"video/mp4",
      size_bytes:takes.find(x=>x.slot===n)?.video.length??23000}))],
  }});
  const headers={"webhook-id":"event","webhook-timestamp":String(NOW/1000),"webhook-signature":await signWebhook(secret,"event",NOW/1000,body)};
  for (let replay=0; replay<2; replay++) expect((await t.fetch("/linq/webhook",{method:"POST",headers,body})).status).toBe(200);
  const messages = () => t.run(ctx=>ctx.db.query("messages").withIndex("by_creator_and_ts", q=>q.eq("creatorId",creatorId)).collect());
  const rows = await messages();
  expect(rows.map(m=>m.channelMessageId)).toEqual([0,1,2,3].map(i=>"batch:att"+i));
  const ids=rows.map(m=>m._id);
  const ready=()=>t.query(internal.core.burst.decide,{messageId:ids[3],now:Date.now()});
  vi.setSystemTime(NOW+19_000);
  for (const n of [4,2,3,1]) {
    await t.action(internal.core.videoBatch.fetchOne,{messageId:ids[n-1],url:attachment(n),mime:"video/mp4"});
    expect((await ready()).act).toBe(n===1?"run":"wait");
  }
  expect((await messages()).map(m=>m.fileId?"ready":m.draftIssue)).toEqual(["ready","download","ready","ready"]);
  const run=(messageId:Id<"messages">)=>t.action(internal.agent.converse.run,{creatorId,messageId});
  const guides=async()=>await app.query(api.agent.draftGuide.list,{})??[];
  const replies=async()=>(await messages()).filter(m=>m.direction==="out").map(m=>m.body);
  const started=performance.now();
  io.phase("album");
  const initial=await run(ids[3]);
  const albumMs=Math.round(performance.now()-started);
  const first=await guides();
  const before=await replies();
  const observations=async()=>(await messages()).filter(m=>m.kind==="file").map((m,index)=>{
    const card=m.draftWatch?.card;
    const present=(v:unknown)=>typeof v==="string" && !!v.trim() && !/^(none|no|n\/a|no speech|no text)$/i.test(v.trim());
    return {slot:index+1, issue:m.draftIssue??null, beats:m.draftWatch?.beats??[],
      audio:card?.audioNow, speech:present(card?.spokenWords) || card?.voiceCarriesIt===true, overlay:present(card?.onScreenText)};
  });
  const watched=await observations();
  const cached=async()=>JSON.stringify((await messages()).filter(m=>m.kind==="file").map(m=>[m._id,m.fileId,m.draftWatch]));
  const originalCache=await cached();
  io.phase("replay");
  await run(ids[3]);
  const replayClean=JSON.stringify(await replies())===JSON.stringify(before) && JSON.stringify(await guides())===JSON.stringify(first);
  const elapsedMs={album:albumMs,followup:0};
  let followup: string|undefined;
  // No broad chat fallback when the initial guide failed. Never buy a retry.
  if (first.length===1 && before.length===1 && !io.blocked.length && replayClean) {
    vi.setSystemTime(NOW+90_000);
    const question=await t.mutation(internal.core.imessage.receiveInbound,{
      creatorId,phone:PHONE,body:MORE,kind:"inbound",channelMessageId:"question",ts:Date.now()-10_000,
    });
    io.phase("followup");
    const began=performance.now();
    followup=(await run(question.messageId!)).reason;
    elapsedMs.followup=Math.round(performance.now()-began);
  }
  const receipts=await replies();
  const saved=await guides();
  const ledger=await t.run(ctx=>ctx.db.query("costEvents").withIndex("by_creator_at",q=>q.eq("creatorId",creatorId)).collect());
  const costs=ledger.map(c=>({kind:c.kind,vendor:c.vendor,ok:c.succeeded,source:c.costSource,
    usd:mode==="live" && c.costSource!=="unknown" ? c.costUsd : null}));
  const expected=io.calls.map(c=>({watch:"watch_finish",edit:"edit_guide",classify:"classify",critic:"critic"}[c.task]+":"+c.model)).sort();
  const visible=[...saved].reverse().map(s=>s.guide);
  const assessment=assess(watched,visible,receipts);
  const sources=await t.run(ctx=>ctx.db.query("finishes").withIndex("by_creator",q=>q.eq("creatorId",creatorId)).collect());
  const reused=followup==="edit guide reused";
  const expectedCalls=["album:watch","album:watch","album:watch","album:edit","album:critic","followup:classify",
    ...(reused ? [] : ["followup:edit","followup:critic"])];
  const checks={
    replayClean, replies:receipts.length===2, twoGuides:saved.length===2,
    stableCache:originalCache===await cached(),
    noBlockedRequests:!io.blocked.length, watchCount:io.calls.filter(c=>c.task==="watch").length===3,
    correctSources:sources.length===2 && sources.every(s=>s.sourceMessages?.join()===ids.join()),
    approvedChoice:!reused || (Boolean(sources[0]?.pickApproval) && visible[1]?.expiresAt===visible[0]?.expiresAt &&
      visible[1]?.steps.length===1 && JSON.stringify(visible[1].steps[0])===JSON.stringify(visible[0]?.steps[0])),
    ledger:io.calls.map(c=>c.phase+":"+c.task).join()===expectedCalls.join() &&
      costs.length===expectedCalls.length && costs.every(c=>c.ok===true) && costs.map(c=>c.kind).sort().join()===expected.join(),
    provenance:assessment.failures.length===0,
  };
  const report={mode,clock:new Date(NOW).toISOString(),checks,elapsedMs,costs,requests:io.calls,blocked:io.blocked,
    routes:[initial.reason,followup],watched,replies:receipts,guides:visible,assessment};
  writeFileSync(join(out,"review.json"), JSON.stringify(report,null,2)+"\n",{mode:0o600});
  expect(io.blocked).toEqual([]);
  expect(Object.values(checks).every(Boolean)).toBe(true);
});
