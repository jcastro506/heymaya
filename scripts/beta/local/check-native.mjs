/**
 * Only a fresh directory from local-backend.mjs native can issue a seat, read
 * progress, pair its synthetic actor, answer the first invitation or exercise STOP.
 * Neither actor, invitation nor message text is accepted or printed here.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { childEnvironment, INVITE, nativeVariables, verifyNativeProject } from "./native.mjs";

const root = realpathSync(fileURLToPath(new URL("../../../", import.meta.url)));
const [target, command, ...extra] = process.argv.slice(2);
let stage = "directory or command verification";

async function check() {
  if (!target || extra.length || !["prepare", "status", "pair", "reply", "stop"].includes(command)) throw Error();
  const { dir, run } = verifyNativeProject(root, target);
  const cli = (args, input = "") => {
    const record = verifyNativeProject(root, dir);
    if (record.run !== run) throw Error();
    return execFileSync(process.execPath, [join(root, "node_modules/convex/bin/main.js"), ...args], {
      encoding: "utf8", cwd: dir, env: childEnvironment(dir), stdio: "pipe", timeout: 35_000, input,
    });
  };
  const action = (name) => {
    stage = "private " + name + " check";
    return JSON.parse(cli(["run", "qaNative:" + name, JSON.stringify({ run })]));
  };
  const status = () => {
    const report = action("status");
    const fields = ["account", "named", "admitted", "started", "linkReady", "paired", "delivered",
      "invited", "received", "threeShots", "replied", "filmed", "stopped"];
    if (fields.some(key => typeof report?.[key] !== "boolean")) throw Error();
    return Object.fromEntries(fields.map(key => [key, report[key]]));
  };
  const lock = join(dir, ".native-check");
  mkdirSync(lock, {mode: 0o700});
  try {
    if (command === "prepare") {
      const path = join(dir, INVITE);
      if (existsSync(path) || action("probe") !== true) throw Error();
      stage = "fake service configuration";
      const variables = nativeVariables(verifyNativeProject(root, dir));
      cli(["env", "set"], Object.entries(variables).map(([k, v]) => k + "=" + v + "\n").join(""));
      const code = action("prepare");
      if (typeof code !== "string" || !/^[0-9A-F]{6}(-[0-9A-F]{6}){3}$/.test(code)) throw Error();
      writeFileSync(path, code, { mode: 0o600, flag: "wx" });
      return { prepared: true, ...status() };
    }
    const before = status();
    if (command === "status") return before;
    stage = "signup and invitation checks";
    if (!before.account || !before.admitted || before.stopped) throw Error();
    if (command === "pair") {
      stage = "waiting for the app’s pairing draft";
      if (!before.linkReady || before.paired || (before.started && !before.threeShots)) throw Error();
    } else if (command === "reply") {
      stage = "waiting for the first invitation";
      if (!before.paired || !before.delivered || !before.invited || before.received || before.started) throw Error();
    } else {
      stage = "checking for a completed first shoot in the app";
      if (!before.paired || !before.delivered || !before.started || !before.threeShots ||
          (before.invited && (!before.replied || !before.filmed))) throw Error();
    }
    const proof = action(command);
    const verified = command === "stop" ? ["refusedAfterStop"] : ["rejectedUnsigned", "replaySafe"];
    if (!verified.every(key => proof?.[key] === true)) throw Error();
    const deadline = Date.now() + 90_000;
    do {
      const after = status();
      const complete = command === "pair" ? after.invited === !before.started && after.started === before.started :
        command === "reply" ? after.invited && after.received && after.replied && after.threeShots && after.started :
        after.stopped;
      if (after.paired && !after.linkReady && after.delivered && after.stopped === (command === "stop") && complete)
        return { ...after, ...Object.fromEntries(verified.map(key => [key, true])) };
      await wait(1_500);
    } while (Date.now() < deadline);
    stage = command === "reply" ? "the first-shot worker or its delivery" : "scheduled delivery to the fake phone";
    throw Error();
  } finally {
    rmdirSync(lock);
  }
}

try {
  console.log(JSON.stringify(await check()));
} catch {
  // Never echo CLI output, stack traces, operator inputs, identity or invitation.
  console.error("Native rehearsal failed during " + stage + ". See scripts/beta/local/NATIVE.md.");
  process.exitCode = 1;
}
