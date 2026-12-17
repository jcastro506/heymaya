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
  const setup = async (name="River") => {
    const code = await t.action(qa.prepare,{run});
    if (typeof code !== "string" || !code.length) throw Error("No test invitation");
    expect((await app.mutation(api.onboarding.start.ensureCreator,{timezone:"UTC"})).ok).toBe(true);
    expect((await app.mutation(api.onboarding.start.setName,{firstName:name})).ok).toBe(true);
    expect((await app.mutation(api.onboarding.beta.redeem,{code,adult:true})).ok).toBe(true);
    expect((await app.mutation(api.onboarding.starter.create,{subject:"a blue mug",format:"routine",camera:"hands",minutes:10})).ok).toBe(true);
  };
  const settle = () => t.finishAllScheduledFunctions(() => vi.runAllTimers(), 200);
  const link = async () => {
    const result = await app.mutation(api.core.pairing.createPairingLink,{});
    expect(result.ok && result.deepLink?.startsWith("sms:")).toBe(true);
  };
  return {t,app,statuses,setup,settle,link};
}

describe("signed phone rehearsal through a generated Convex backend", () => {
  it("runs real registration mutations, invitation, first video, rejected signature, replay, two bubbles and STOP", async () => {
    const { t, app, setup, statuses, settle, link } = world();
    await expect(t.query(qa.probe,{run:"other"})).rejects.toThrow();
    await expect(app.query(qa.probe,{run})).rejects.toThrow();
    await setup();
    await expect(t.action(qa.prepare,{run})).rejects.toThrow();
    await expect(t.action(qa.pair,{run})).rejects.toThrow();
    await link();
    expect(await t.action(qa.status,{run})).toEqual({
      account:true,named:true,admitted:true,started:true,linkReady:true,paired:false,delivered:false,stopped:false,
    });
    expect(await t.action(qa.pair,{run})).toEqual({rejectedUnsigned:true,replaySafe:true});
    expect(statuses).toEqual([401,200,200]);
    expect((await app.query(api.onboarding.start.progress,{}))?.paired).toBe(true);
    await expect(t.action(qa.pair,{run})).rejects.toThrow();
    await expect(t.action(qa.stop,{run})).rejects.toThrow();
    await settle();
    expect(await t.action(qa.status,{run})).toMatchObject({linkReady:false,paired:true,delivered:true,stopped:false});
    expect(statuses.filter(s=>s===202)).toHaveLength(2);
    expect(await t.action(qa.stop,{run})).toEqual({refusedAfterStop:true});
    await settle();
    const report = await t.action(qa.status,{run});
    expect(report).toMatchObject({paired:true,delivered:true,stopped:true});
    expect(Object.values(report).every(v => typeof v === "boolean")).toBe(true);
    expect(statuses.filter(s=>s===202)).toHaveLength(3);
    await expect(t.action(qa.stop,{run})).rejects.toThrow();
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
});
