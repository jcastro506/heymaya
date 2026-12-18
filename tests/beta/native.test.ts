// @vitest-environment node
// Runs the generated, restricted project in memory. No real ports, login or CLI.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { convexTest } from "convex-test";
import { anyApi } from "convex/server";
import schema from "../../convex/schema";
import { api } from "../../convex/_generated/api";
import { FIRST_INVITE, firstSequence } from "../../convex/onboarding/firstText";
import {
  createNativeProject, childEnvironment, nativeVariables, verifyNativeProject, CLOUD, SITE, SENDER,
} from "../../scripts/beta/local/native.mjs";

const root = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
const issuer = "https://native-example-01.clerk.accounts.dev";
const isolated = createNativeProject(root, issuer);
const { dir, run } = isolated;
const backend = join(dir, "convex");
const load = (file: string) => import(/* @vite-ignore */ join(backend, file));
const modules = Object.fromEntries(readdirSync(backend, {recursive:true, encoding:"utf8"})
  .filter(f => f.endsWith(".ts") || f.endsWith(".js")).map(f => ["./" + f, () => load(f)]));
const qa = anyApi.qaNative;
const environment = () => ({ ...nativeVariables(isolated), CONVEX_CLOUD_URL: CLOUD, CONVEX_SITE_URL: SITE, PART_GAP_SCALE: "0" });
const selection = "CONVEX_DEPLOYMENT=anonymous:anonymous-agent\nNEXT_PUBLIC_CONVEX_URL=" + CLOUD + "\nNEXT_PUBLIC_CONVEX_SITE_URL=" + SITE;
const config = join(dir, ".convex/local/default");
mkdirSync(config,{recursive:true});
const ports = { cloud:3290, site:3291 };
const state = { deploymentName:"anonymous-agent", ports };
const writeSelection = (file=selection) => writeFileSync(join(dir, ".env.local"), file);
const writeState = (data=state) => writeFileSync(join(config,"config.json"), JSON.stringify(data));

beforeEach(() => {
  writeSelection();
  writeState();
  vi.stubGlobal("process", Object.create(process, { env: { value: environment() } }));
  vi.stubGlobal("fetch", () => { throw Error("No network in native offline QA"); });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
afterAll(() => rmSync(dir, { recursive:true, force:true }));

describe("one-use native stack", () => {
  it("pins the original audience to an exact dev issuer and excludes unrelated routes and local templates", () => {
    expect(verifyNativeProject(root, dir)).toEqual(isolated);
    const text = (file:string) => readFileSync(join(backend,file),"utf8");
    expect(text("auth.config.ts")).toContain(JSON.stringify(issuer));
    expect(text("auth.config.ts")).toContain('applicationID: "convex"');
    expect(text("http.ts").match(/http\.route\(/g)).toHaveLength(2);
    expect(text("crons.ts")).not.toContain("interval(");
    expect(existsSync(join(backend,"qaScale.ts"))).toBe(false);
    expect(existsSync(join(backend,"qaOpportunities.ts"))).toBe(false);
    expect(readdirSync(join(dir, "lib")).sort()).toEqual(["appLink.ts","siteEvents.ts","siteProof.ts"]);
    expect(text("integrations/linq/client.ts")).toContain("nativeFetch as fetch");
    expect(text("integrations/openrouter/client.ts")).toContain("nativeFetch as fetch");
    expect(text("billing/stripe.ts")).toContain("createFetchHttpClient(fetch)");
    expect(Object.keys(childEnvironment(dir)).sort()).toEqual(["CONVEX_AGENT_MODE","DO_NOT_TRACK","HOME","LANG","PATH","TMPDIR"]);
    expect(nativeVariables(isolated).LINQ_WEBHOOK_SECRET === nativeVariables(isolated).LINQ_WEBHOOK_SECRET).toBe(false);
  });
  it("rejects production domains, redirects and untrusted issuer decorations before creating a project", () => {
    for(const bad of ["", "https://clerk.example.com", "http://fake.clerk.accounts.dev", issuer+"/", issuer+"?x", issuer+"@evil.invalid",
      issuer+".evil.invalid", "https://one.two.clerk.accounts.dev", issuer+":443", issuer+"\n#"]) {
      expect(() => createNativeProject(root,bad)).toThrow(/development issuer/);
    }
  });
  it("will not select a deployment from the checkout, arbitrary .env keys, another port or the cloud", () => {
    expect(() => verifyNativeProject(root,root)).toThrow();
    expect(() => verifyNativeProject("other",dir)).toThrow();
    for(const bad of ["",selection.replace("anonymous:","prod:"),selection+"\nCONVEX_DEPLOY_KEY=dummy",
      selection.replace(CLOUD,"https://example.convex.cloud"),selection.replace("3291","3211"),
      selection+"\nCONVEX_SELF_HOSTED_URL=" + CLOUD, selection+"\nCONVEX_URL="+CLOUD]) {
      writeSelection(bad);
      expect(() => verifyNativeProject(root,dir)).toThrow();
    }
    writeSelection();
    for(const data of [{...state,ports:{ cloud:3210,site:3211 }},{...state,cloudProjectId:12},{ ...state, deploymentName:"other"}]) {
      writeState(data);
      expect(() => verifyNativeProject(root,dir)).toThrow();
    }
  });
  it("rejects mismatched run, cloud, keys and line, before any external fetch", async () => {
    const { assertLocal, nativeFetch } = await load("qaNativeTransport.ts");
    const valid = environment();
    for(const [key,v] of Object.entries({
      ENVIRONMENT_NAME:"staging", MAYA_NATIVE_RUN:"another", EVAL_FAKES:"0", CLERK_JWT_ISSUER_DOMAIN:"https://wrong.invalid",
      CONVEX_SITE_URL:"http://127.0.0.1:3211", CONVEX_CLOUD_URL:"https://other.invalid", LINQ_BASE_URL:SITE+"/fake/linq/../",
      LINQ_LINE_NUMBER:SENDER, LINQ_API_KEY:"other", CLERK_SECRET_KEY:"dummy", MODEL_FAKE:"0", GOOGLE_CLIENT_SECRET:"dummy",
    })) {
      process.env[key]=v;
      expect(assertLocal).toThrow();
      if(key in valid) process.env[key]=valid[key as keyof typeof valid]; else delete process.env[key];
    }
    expect(assertLocal).not.toThrow();
    const transport = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch",transport);
    const fake = SITE + "/fake/linq/v3/messages";
    const payload = { method:"POST", headers:{authorization:"Bearer fake-linq"}, body:JSON.stringify({
      to:[SENDER],message:{parts:[{type:"text",value:"hi"}]},
    })};
    for (const bad of [fake + "?", fake + "#", fake.replace("3291","3211"), fake.replace("127.0.0.1","localhost"),
      fake.replace("127.0.0.1","127.0.0.1@external.invalid"), SITE+"/fake/other", "https://external.invalid"]) {
      await expect(nativeFetch(bad,payload)).rejects.toThrow();
    }
    await expect(nativeFetch(fake, {...payload,body:payload.body.replace(SENDER,"+12025550144")})).rejects.toThrow();
    await expect(nativeFetch(fake, {...payload,headers:{}})).rejects.toThrow();
    for (const value of ["a blue mug", "my scratched blue mug ", "My scratched blue mug", "my scratched blue mug\nSTOP", "watch @example"]) {
      const request = {method:"POST",headers:{"webhook-signature":"v1,invalid"},body:JSON.stringify({
        event_type:"message.received",data:{sender_handle:{handle:SENDER},chat:{id:"fchat"+SENDER.slice(1)},parts:[{type:"text",value}]},
      })};
      await expect(nativeFetch(SITE+"/linq/webhook",request)).rejects.toThrow();
    }
    expect(transport).not.toHaveBeenCalled();
    await nativeFetch(fake,payload);
    expect(transport).toHaveBeenCalledWith(fake,expect.objectContaining({redirect:"error"}));
  });
});

function world() {
  vi.useFakeTimers({now: Date.UTC(2026,9,1,15)});
  const t = convexTest(schema, modules);
  const app = t.withIdentity({ subject:"user_nativeFixture", email:"native@example.invalid", issuer });
  const statuses: number[] = [];
  vi.stubGlobal("fetch",async (target:string, args:RequestInit) => {
    if (new URL(target).origin !== SITE || args.redirect !== "error") throw Error("Outside fixture site");
    const response = await t.fetch(new URL(target).pathname, args);
    statuses.push(response.status);
    return response;
  });
  const setup = async (name?: string) => {
    const code = await t.action(qa.prepare,{run});
    if (typeof code !== "string" || !code.length) throw Error("No test invitation");
    expect((await app.mutation(api.onboarding.start.ensureCreator,{timezone:"UTC"})).ok).toBe(true);
    if (name) expect((await app.mutation(api.onboarding.start.setName,{firstName:name})).ok).toBe(true);
    expect((await app.mutation(api.onboarding.beta.redeem,{code,adult: true, aiConsent: true })).ok).toBe(true);
  };
  const settle = () => t.finishAllScheduledFunctions(() => vi.runAllTimers(), 200);
  const link = async () => {
    const result = await app.mutation(api.core.pairing.createPairingLink,{});
    expect(result.ok && result.deepLink?.startsWith("sms:")).toBe(true);
  };
  return {t,app,statuses,setup,settle,link};
}

// Verify the phone transcript inside the isolated database. The pilot app
// should receive only workspace data, even though delivery was successful.
async function phoneLog(t:ReturnType<typeof world>["t"]) {
  return t.run(async ctx => (await ctx.db.query("messages").order("desc").collect())
    .filter(m => m.direction === "out")
    .map(m => ({kind:m.kind,body:m.body,delivered:m.deliveredAt !== undefined})));
}

describe("signed phone rehearsal through a generated Convex backend", () => {
  it("pairs without a name or project, processes one signed answer, records filming from the app and honors STOP", async () => {
    const { t, app, setup, statuses, settle, link } = world();
    await expect(t.query(qa.probe,{run:"other"})).rejects.toThrow();
    await expect(app.query(qa.probe,{run})).rejects.toThrow();
    await setup();
    await expect(t.action(qa.prepare,{run})).rejects.toThrow();
    await expect(t.action(qa.pair,{run})).rejects.toThrow();
    await expect(t.action(qa.reply,{run})).rejects.toThrow();
    await link();
    expect(await t.action(qa.status,{run})).toEqual({
      account:true,named:false,admitted:true,started:false,linkReady:true,paired:false,delivered:false,
      invited:false,received:false,threeShots:false,replied:false,filmed:false,stopped:false,
    });
    expect(await t.action(qa.pair,{run})).toEqual({rejectedUnsigned:true,replaySafe:true});
    expect(statuses).toEqual([401,200,200]);
    expect((await app.query(api.onboarding.start.progress,{}))?.paired).toBe(true);
    await expect(t.action(qa.pair,{run})).rejects.toThrow();
    await expect(t.action(qa.reply,{run})).rejects.toThrow();
    await expect(t.action(qa.stop,{run})).rejects.toThrow();
    await settle();
    expect(await t.action(qa.status,{run})).toMatchObject({
      linkReady:false,paired:true,delivered:true,invited:true,received:false,started:false,stopped:false,
    });
    expect(statuses.filter(s=>s===202)).toHaveLength(1);
    const initial = await app.query(api.ui.today,{});
    expect(initial).toMatchObject({paired:true,canText:true,starter:false,linked:false,sentToday:[]});
    expect(await phoneLog(t)).toEqual([{kind:"hello",body:FIRST_INVITE,delivered:true}]);
    expect((await app.mutation(api.share.conversation,{})).number).toMatch(/^\+[1-9]\d{7,14}$/);
    expect(statuses.filter(s=>s===202)).toHaveLength(1);
    await expect(t.action(qa.stop,{run})).rejects.toThrow();
    await expect(app.action(qa.reply,{run})).rejects.toThrow();
    await expect(t.action(qa.reply,{run:"other"})).rejects.toThrow();
    expect(await t.action(qa.reply,{run})).toEqual({rejectedUnsigned:true,replaySafe:true});
    expect(statuses.slice(-3)).toEqual([401,200,200]);
    expect(await t.action(qa.status,{run})).toMatchObject({received:true,replied:false,started:false,filmed:false});
    await expect(t.action(qa.reply,{run})).rejects.toThrow();
    await settle();
    expect(statuses.filter(s=>s===202)).toHaveLength(2);
    const expected = firstSequence({subject:"my scratched blue mug",scene:"mug",format:"routine",camera:"hands"});
    const projects = await app.query(api.ui.ideas,{savedOnly:true});
    expect(projects).toHaveLength(1);
    const idea = projects![0];
    expect(idea.shotList?.split("\n").slice(0,3)).toEqual(expected.shots);
    expect(idea.project?.stage).toBe("planned");
    expect(await app.query(api.ui.today,{})).toMatchObject({starter:true,sentToday:[]});
    expect(await phoneLog(t)).toMatchObject([
      {kind:"reply",body:expected.shots[0]+" I saved all three shots in Today.",delivered:true},
      {kind:"hello",body:FIRST_INVITE,delivered:true},
    ]);
    expect(await t.action(qa.status,{run})).toMatchObject({received:true,started:true,replied:true,threeShots:true,filmed:false});
    await expect(t.action(qa.reply,{run})).rejects.toThrow();
    await expect(t.action(qa.stop,{run})).rejects.toThrow();
    const change = {ideaId:idea.id,stage:"filmed",revision:idea.project!.changedAt};
    const unrelated = t.withIdentity({subject:"user_stranger",issuer});
    expect(await unrelated.query(api.ui.ideas,{})).toBeNull();
    expect((await unrelated.mutation(api.ui.project,change)).ok).toBe(false);
    expect((await app.mutation(api.ui.project,{...change,revision:0})).ok).toBe(false);
    expect((await t.action(qa.status,{run})).filmed).toBe(false);
    expect(await app.mutation(api.ui.project,change)).toMatchObject({ok:true,changed:true,ideaId:idea.id});
    expect((await t.action(qa.status,{run})).filmed).toBe(true);
    const returned = t.withIdentity({subject:"user_nativeFixture",issuer});
    const resumed = await returned.query(api.ui.ideas,{savedOnly:true});
    expect(resumed).toMatchObject([{id:idea.id,project:{stage:"filmed"},shotList:idea.shotList}]);
    expect((await returned.query(api.onboarding.start.progress,{}))?.paired).toBe(true);
    expect(await t.action(qa.stop,{run})).toEqual({refusedAfterStop:true});
    expect(await app.mutation(api.share.conversation,{})).toEqual({});
    expect(await app.query(api.ui.today,{})).toMatchObject({canText:false,sentToday:[]});
    await settle();
    const report = await t.action(qa.status,{run});
    expect(report).toMatchObject({paired:true,delivered:true,replied:true,threeShots:true,filmed:true,stopped:true});
    expect(Object.values(report).every(v => typeof v === "boolean")).toBe(true);
    expect(statuses.filter(s=>s===202)).toHaveLength(3);
    await expect(t.action(qa.stop,{run})).rejects.toThrow();
    await expect(t.action(qa.reply,{run})).rejects.toThrow();
    expect(await t.query(api.ui.today,{})).toBeNull();
    expect(await t.query(api.ui.ideas,{})).toBeNull();
  },20000);
  it("keeps a prior starter and sends one combined tip without creating another project", async () => {
    const { t, app, setup, statuses, settle, link } = world();
    await setup("River");
    const prior = await app.mutation(api.onboarding.starter.create,{subject:"a blue mug",format:"routine",camera:"hands",minutes:10});
    expect(prior.ok).toBe(true);
    await link();
    await t.action(qa.pair,{run});
    await settle();
    const state = await t.action(qa.status,{run});
    expect(state).toMatchObject({named:true,paired:true,delivered:true,invited:false,started:true,threeShots:true,replied:false});
    expect(statuses.filter(s=>s===202)).toHaveLength(1);
    expect(await app.query(api.ui.today,{})).toMatchObject({starter:true,sentToday:[]});
    expect(await phoneLog(t)).toMatchObject([{kind:"hello",body:expect.stringContaining("blue mug")}]);
    await expect(t.action(qa.reply,{run})).rejects.toThrow();
    expect(await app.query(api.ui.ideas,{})).toMatchObject([{id:prior.ideaId}]);
    expect(await t.action(qa.stop,{run})).toEqual({refusedAfterStop:true});
    await settle();
    expect((await t.action(qa.status,{run})).stopped).toBe(true);
    expect(statuses.filter(s=>s===202)).toHaveLength(2);
  },20000);
  it("refuses an unrelated name or more than one actor", async () => {
    const {t, setup, link, statuses} = world();
    await setup("Someone");
    await link();
    await expect(t.action(qa.pair,{run})).rejects.toThrow();
    const newPhone = t.withIdentity({subject:"user_unrelated",issuer});
    await newPhone.mutation(api.onboarding.start.ensureCreator,{});
    await expect(t.action(qa.status,{run})).rejects.toThrow();
    expect(statuses).toHaveLength(0);
  });
  it("does not submit an expired link and confirms the code rotation", async () => {
    const {t,setup,link,statuses} = world();
    await setup();
    await link();
    vi.setSystemTime(Date.now()+16*60_000);
    await expect(t.action(qa.pair,{run})).rejects.toThrow();
    expect(statuses).toHaveLength(0);
    await link();
    expect(await t.action(qa.status,{run})).toMatchObject({linkReady:true});
  });
  it("refuses a second project when the app already made a starter after pairing", async () => {
    const {t,app,setup,link,settle,statuses} = world();
    await setup();
    await link();
    await t.action(qa.pair,{run});
    await settle();
    const first = await app.mutation(api.onboarding.starter.create,{subject:"my shoes",format:"routine",camera:"hands",minutes:10});
    await expect(t.action(qa.reply,{run})).rejects.toThrow();
    await expect(t.action(qa.stop,{run})).rejects.toThrow();
    expect(await app.query(api.ui.ideas,{})).toMatchObject([{id:first.ideaId}]);
    expect(statuses.filter(status => status===202)).toHaveLength(1);
  });
});

// Execute the real CLI argument, state and redaction logic in memory. Even a
// broken mock cannot launch a Convex process because the executable is absent.
async function checked(command:string, replies: unknown[], ...extra:string[]) {
  const saved = process;
  const capture = vi.spyOn(console,"log").mockImplementation(() => {});
  const warning = vi.spyOn(console,"error").mockImplementation(() => {});
  const calls: string[] = [];
  const fake = Object.create(saved, {
    argv:{value:["node","check-native.mjs",dir,command,...extra]},
    execPath:{value:join(dir,"no-executable-here")},
    exitCode:{value:0,writable:true},
  });
  vi.stubGlobal("process",fake);
  vi.resetModules();
  vi.doMock("node:child_process",() => ({
    spawn:() => { throw Error("No processes in QA tests"); },
    execFileSync:(_bin:string, args:string[], options: {cwd:string;env:Record<string,string>}) => {
      if (args.length !== 4 || args[1] !== "run" || args[3] !== JSON.stringify({run}) ||
          options.cwd !== dir || options.env.CONVEX_AGENT_MODE !== "anonymous") throw Error("Unexpected invocation");
      calls.push(args[2]);
      if (!replies.length) throw Error("private-throw-marker");
      return JSON.stringify(replies.shift());
    },
  }));
  try {
    await import("../../scripts/beta/local/check-native.mjs");
    return {code:fake.exitCode,calls,output:capture.mock.calls.flat().join(""),error:warning.mock.calls.flat().join("")};
  } finally {
    vi.doUnmock("node:child_process");
    vi.stubGlobal("process",saved);
    capture.mockRestore();
    warning.mockRestore();
  }
}

describe("local operator commands",() => {
  const draft = {account:true,admitted:true,named:false,linkReady:true,paired:false,delivered:false,invited:false,
    received:false,started:false,threeShots:false,replied:false,filmed:false,stopped:false};
  const intro = {...draft,linkReady:false,paired:true,delivered:true,invited:true};
  const project = {...intro,received:true,started:true,threeShots:true,replied:true};
  const filmed = {...project,filmed:true};
  const signed = {rejectedUnsigned:true,replaySafe:true};
  const prior = {...draft,named:true,started:true,threeShots:true};
  const combined = {...prior,paired:true,linkReady:false,delivered:true};
  it.each([
    ["pair",draft,signed,intro],
    ["reply",intro,signed,project],
    ["stop",filmed,{refusedAfterStop:true},{...filmed,stopped:true}],
    ["pair",prior,signed,combined],
  ] as const)("accepts the expected transition for %s without printing any private fields",async (cmd,before,proof,after) => {
    const result = await checked(cmd,[before,{...proof,log:"private"}, {...after,owner:"private",code:"private"}]);
    expect(result.code).toBe(0);
    expect(result.calls).toEqual(["qaNative:status","qaNative:"+cmd,"qaNative:status"]);
    expect(JSON.parse(result.output)).toEqual({...after,...proof});
    expect(result.error).toBe("");
    expect(existsSync(join(dir,".native-check"))).toBe(false);
  });
  it("rejects arbitrary text and out-of-order events before invoking a write",async () => {
    const extra = await checked("reply",[],"private");
    expect(extra.calls).toHaveLength(0);
    expect(extra.code).toBe(1);
    expect(extra.error).not.toContain("private");
    for (const [command,before] of [
      ["pair",intro], ["reply",draft], ["reply",combined], ["reply",project],
      ["stop",project], ["stop",{...filmed,stopped:true}], ["stop",{...filmed,threeShots:undefined}],
    ] as const) {
      const result = await checked(command,[before]);
      expect(result).toMatchObject({code:1,calls:["qaNative:status"],output:""});
      expect(existsSync(join(dir,".native-check"))).toBe(false);
    }
    const failure = await checked("reply",[intro]);
    expect(failure).toMatchObject({code:1,calls:["qaNative:status","qaNative:reply"],output:""});
    expect(failure.error).not.toContain("private-throw-marker");
  });
});
