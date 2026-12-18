import {afterEach, expect, it, vi} from "vitest";
import {api, internal} from "../../../convex/_generated/api";
import {VERSION} from "../../../convex/lib/usage";
import {cleanup, DAY, FALL, HOUR, newWorld, type Account} from "./world";

afterEach(cleanup);

it("counts only consenting first steps through signed pairing, a text-created plan and the app",async()=>{
  const w = newWorld();
  await w.t.mutation(internal.onboarding.beta.configure,{mode:"open"});
  const creators: Account[] = [];
  for (let i=0; i<20; i++) {
    const c = await w.create(i+1);
    creators.push(c);
    await w.admit(c);
    expect((await c.app.mutation(api.core.pairing.createPairingLink,{})).ok).toBe(true);
    if (i>=10) await w.pairByText(c);
  }
  await w.settle();
  // Five waiting for their first pairing, five who never send, five who
  // already paired and five who use the full product without enrolling.
  for (const c of creators.slice(0,15)) {
    expect(await c.app.mutation(api.account.usage.choose,
      {owner:c.creatorId,version:VERSION,revision:0,enabled:true})).toBe(true);
  }
  const joining = creators.slice(0,5);
  for (const c of joining) await w.pairByText(c);
  await w.settle();
  const makers = [...joining,...creators.slice(15)];
  vi.setSystemTime(Date.now()+5000);
  for (const c of makers) {
    const key = "subject-"+c.seat;
    expect(await w.incoming(c,key,"my scratched blue mug")).toBe(200);
    expect(await w.incoming(c,key,"my scratched blue mug",{eventId:"retry-"+key})).toBe(200);
  }
  await w.settle();
  expect(Date.now()-FALL).toBeLessThan(DAY);
  vi.setSystemTime(FALL+DAY+HOUR);
  for (const c of makers) {
    const plans = await c.app.query(api.ui.ideas,{});
    expect(plans).toHaveLength(1);
    expect((await c.app.mutation(api.ui.project,{ideaId:plans![0].id,stage:"filmed"})).ok).toBe(true);
  }
  await w.incoming(joining[0],"stop","STOP");
  await w.settle();
  await w.audit();
  vi.stubEnv("MAYA_OPERATOR_SUBJECTS","user_Report");
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN","https://example.test");
  const operator = w.t.withIdentity({subject:"user_Report",issuer:"https://example.test"});
  const report = () => operator.query(api.ops.pilot,{});
  vi.setSystemTime(FALL+7*DAY+HOUR);
  const result = await report();
  expect(result).toMatchObject({admitted:20,volunteers:15,week:{
    counts:{paired:5,messageIn:5,messageDelivered:5,stopped:null},
    onboarding:{
      entry:{alreadyPaired:5,unpaired:10},
      pairing:{observed:5,noEvidence:5,timing:{firstDay:5}},
      projectCreated:{observed:5,noEvidence:10,timing:{firstDay:5}},
      markedFilmed:{observed:5,noEvidence:10,timing:{firstDay:0,restOfWeek:5}},
    },
  }});
  const snapshot = JSON.stringify(result);
  expect(snapshot).not.toMatch(/subject-|journey-|mug|202555|\d{10}|revision|creatorId|token|https:/i);
  for (const c of creators) expect(snapshot).not.toContain(c.creatorId);
  expect(await joining[0].app.mutation(api.account.usage.choose,
    {owner:joining[0].creatorId,version:VERSION,revision:1,enabled:false})).toBe(true);
  expect(await report()).toMatchObject({volunteers:14,week:{
    onboarding:{pairing:null,projectCreated:null,markedFilmed:null},
  }});
  vi.setSystemTime(FALL+36*DAY);
  expect(await report()).toMatchObject({admitted:20,volunteers:null,week:null,month:null});
},30_000);
