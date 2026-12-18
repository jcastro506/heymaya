/**
 * Build a single-use native rehearsal. Only the new temp tree gets these helpers.
 * The Swift app still authenticates with a normal Clerk development session.
 */
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import {
  cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { tmpdir } from "node:os";
import ts from "typescript";
import { copyAppSources } from "./copyAppSources.mjs";

const MARKER = ".maya-native-only";
const TEMP = realpathSync(tmpdir());
export const CLOUD = "http://127.0.0.1:3290";
export const SITE = "http://127.0.0.1:3291";
// The line is hardcoded by eval/fakeLinq. The sender is in the 555-01xx fiction range.
export const LINE = "+15550100000";
export const SENDER = "+12025550139";
export const INVITE = ".native-invite";
const failure = () => { throw Error("Expected a fresh, isolated native rehearsal on ports 3290 and 3291"); };

function developmentIssuer(value) {
  if (typeof value !== "string" || !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.clerk\.accounts\.dev$/.test(value))
    throw Error("Set MAYA_QA_CLERK_ISSUER to the public Clerk development issuer, with https and no trailing slash");
  return value;
}

/** Never load the caller's .env, CLI login, service keys or deployment selectors. */
export function childEnvironment(dir) {
  return {
    HOME: join(dir, "home"), PATH: process.env.PATH, TMPDIR: TEMP,
    LANG: "en_US.UTF-8", CONVEX_AGENT_MODE: "anonymous", DO_NOT_TRACK: "1",
  };
}

export function nativeVariables({ issuer, run }) {
  return {
    ENVIRONMENT_NAME: "local", MAYA_QA_ONLY: "1", MAYA_NATIVE_RUN: run,
    CLERK_JWT_ISSUER_DOMAIN: developmentIssuer(issuer),
    MODEL_FAKE: "1", OPENROUTER_API_KEY: "fixture", SCRAPE_FIXTURES: "spec",
    EVAL_FAKES: "1", LINQ_LINE_NUMBER: LINE, LINQ_BASE_URL: SITE + "/fake/linq",
    LINQ_API_KEY: "fake-linq", LINQ_WEBHOOK_SECRET: "whsec_" + randomBytes(32).toString("base64"),
  };
}

const router = [
  'import { httpRouter } from "convex/server";',
  'import { linq } from "./eval/fakeLinq";',
  'import { linqWebhookHttp } from "./imessage/linqWebhook";',
  "const http = httpRouter();",
  'http.route({ path: "/linq/webhook", method: "POST", handler: linqWebhookHttp });',
  'http.route({ pathPrefix: "/fake/linq/", method: "POST", handler: linq });',
  "export default http;",
].join("\n");

// Pin every application fetch in the copy, including default fetch arguments in
// shared integrations. Import at EOF so "use node" remains a directive. Fail closed
// when a new module adds a different transport. No change to the production tree.
function restrictNetwork(backend) {
  const packages = new Set(["convex/server", "convex/values", "convex-helpers/server/triggers",
    "convex-helpers/server/customFunctions", "zod"]);
  for (const rel of readdirSync(backend, { recursive: true })) {
    if (!/\.(ts|js)$/.test(rel) || rel.endsWith(".d.ts")) continue;
    const file = join(backend, rel);
    let source = readFileSync(file, "utf8");
    if (/\b(?:globalThis|global|self|window)\s*(?:\.|\[)\s*["']?fetch\b|\b(?:WebSocket|XMLHttpRequest|EventSource)\s*\(/.test(source))
      throw Error("Unreviewed network access in " + rel);
    for (const {fileName} of ts.preProcessFile(source, true, true).importedFiles) {
      if (fileName.startsWith(".") || packages.has(fileName)) continue;
      if (fileName === "stripe") {
        if (source.includes('import type Stripe from "stripe";')) continue;
        if (rel !== "billing/stripe.ts" || !source.includes("Stripe.createFetchHttpClient()")) failure();
        source = source.replace("Stripe.createFetchHttpClient()", "Stripe.createFetchHttpClient(fetch)");
        continue;
      }
      throw Error("Unreviewed import in " + rel);
    }
    if (/\bfetch\b/.test(source)) {
      const path = relative(dirname(file), join(backend, "qaNativeTransport"));
      source += "\nimport { nativeFetch as fetch } from " + JSON.stringify(path.startsWith(".") ? path : "./" + path) + ";\n";
    }
    writeFileSync(file, source);
  }
}

export function createNativeProject(root, publicIssuer) {
  const issuer = developmentIssuer(publicIssuer);
  const dir = mkdtempSync(join(TEMP, "maya-native-"));
  const run = randomBytes(16).toString("hex");
  const record = { dir, run, issuer, root };
  const backend = join(dir, "convex");
  mkdirSync(join(dir, "home"));
  const { dependencies } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ private: true, name: "maya-native-qa", dependencies }));
  symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "dir");
  copyAppSources(root, dir);
  cpSync(join(root, "convex"), backend, {
    recursive: true,
    filter(path) {
      const name = basename(path);
      if (name.startsWith(".") || name.includes(" ") || name.endsWith(".test.ts") ||
          ["__tests__", "crons.ts", "http.ts", "auth.config.ts"].includes(name)) return false;
      if (lstatSync(path).isSymbolicLink()) failure();
      return true;
    },
  });
  restrictNetwork(backend);
  const auth = readFileSync(join(root, "convex", "auth.config.ts"), "utf8");
  if (!auth.includes("process.env.CLERK_JWT_ISSUER_DOMAIN") || !auth.includes('applicationID: "convex"')) failure();
  // Provide the dev issuer before the first push. The local DB has no variables yet.
  writeFileSync(join(backend, "auth.config.ts"), auth.replace("process.env.CLERK_JWT_ISSUER_DOMAIN", JSON.stringify(issuer)));
  writeFileSync(join(backend, "crons.ts"), 'import { cronJobs } from "convex/server"; export default cronJobs();\n');
  writeFileSync(join(backend, "http.ts"), router);
  const constants = { RUN: run, ISSUER: issuer, CLOUD, SITE, LINE, SENDER };
  writeFileSync(join(backend, "qaNativeConfig.ts"),
    Object.entries(constants).map(([k,v]) => "export const " + k + " = " + JSON.stringify(v) + ";").join("\n"));
  for (const file of ["qaNative.ts", "qaNativeTransport.ts"])
    cpSync(join(root, "scripts/beta/local", file + ".template"), join(backend, file));
  writeFileSync(join(dir, MARKER), JSON.stringify(record), { mode: 0o600, flag: "wx" });
  return record;
}

function ownFile(dir, relativePath) {
  const path = join(dir, relativePath);
  if (realpathSync(path) !== path || !lstatSync(path).isFile()) failure();
  return readFileSync(path, "utf8");
}

/** Check deployment state before every Convex CLI command, including setup. */
export function verifyNativeProject(root, target) {
  const dir = realpathSync(target);
  if (dirname(dir) !== TEMP || !/^maya-native-[a-zA-Z0-9]{6}$/.test(basename(dir)) ||
      (lstatSync(dir).mode & 0o077) !== 0 || existsSync(join(dir, ".env"))) failure();
  const record = JSON.parse(ownFile(dir, MARKER));
  if (record.root !== root || record.dir !== dir || !/^[0-9a-f]{32}$/.test(record.run)) failure();
  developmentIssuer(record.issuer);
  const found = new Set();
  for (const line of ownFile(dir, ".env.local").split(/\r?\n/)) {
    const content = line.split("#")[0].trim();
    if (!content) continue;
    const match = /^(?:NEXT_PUBLIC_)?(CONVEX_URL|CONVEX_SITE_URL|CONVEX_DEPLOYMENT)=([^\s]+)$/.exec(content);
    if (!match || found.has(match[1])) failure();
    const [, key, value] = match;
    if (key === "CONVEX_DEPLOYMENT" ? !/^CONVEX_DEPLOYMENT=anonymous:(?:anonymous-)?agent$/.test(content) :
        key === "CONVEX_URL" ? value !== CLOUD : value !== SITE) failure();
    found.add(key);
  }
  if (!found.has("CONVEX_DEPLOYMENT") || !found.has("CONVEX_URL")) failure();
  const {ports, deploymentName, cloudProjectId} = JSON.parse(ownFile(dir, ".convex/local/default/config.json"));
  if (ports?.cloud !== 3290 || ports?.site !== 3291 || deploymentName !== "anonymous-agent" || cloudProjectId != null)
    failure();
  return record;
}

export function startNative(root, publicIssuer) {
  const { dir } = createNativeProject(root, publicIssuer);
  console.log("Native local test directory", dir);
  console.log("Simulator deployment", CLOUD);
  const child = spawn(process.execPath, [
    join(root, "node_modules/convex/bin/main.js"), "dev", "--typecheck", "disable", "--codegen", "disable",
    "--local-cloud-port", "3290", "--local-site-port", "3291", "--tail-logs", "disable",
  ], { cwd: dir, env: childEnvironment(dir), stdio: ["ignore", "pipe", "pipe"] });
  // Only forward milestones. Raw vendor and CLI logs can contain private values.
  const report = (chunk) => {
    const text = chunk.toString();
    if (/Convex functions ready/i.test(text)) console.log("Native backend ready for prepare");
    else if (/port.+(?:in use|not available)/i.test(text)) console.error("Ports 3290 and 3291 must both be free");
    else if (/(?:failed|error)/i.test(text)) console.error("Native backend startup or refresh reported an error");
  };
  child.stdout.on("data", report);
  child.stderr.on("data", report);
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
  return new Promise((resolve) => {
    child.on("error", () => resolve(1));
    child.on("exit", (code, signal) => resolve(code ?? (signal === "SIGINT" ? 0 : 1)));
  });
}
