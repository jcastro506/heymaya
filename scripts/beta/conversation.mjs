#!/usr/bin/env node
/** No arguments runs the complete offline bank. No destination, message text,
 * deployment, local dotenv file or arbitrary model is accepted from the caller. */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

function fail(detail) {
  console.error(detail);
  process.exit(1);
}

const args = process.argv.slice(2);
const usage = "node scripts/beta/conversation.mjs [--holdout] [--dry-live[=case,...] | --paid=case,... --max-usd=0.50]";
if (args.length === 1 && args[0] === "--help") {
  console.log(usage);
  process.exit(0);
}
const holdout = args[0] === "--holdout";
if (holdout) args.shift();
const pattern = /^[a-z-]+(,[a-z-]+){0,2}$/;
const mode = !args.length
  ? "offline"
  : args.length === 1 && /^--dry-live(?:=.+)?$/.test(args[0])
    ? "dry-live"
    : args.length === 2 && args[0].startsWith("--paid=") && /^--max-usd=(?:0\.\d{2}|1\.00)$/.test(args[1])
      ? "paid"
      : null;
if (!mode) fail(usage);
const env = Object.fromEntries(
  ["HOME", "PATH", "USER", "TMPDIR", "TMP", "TEMP", "SystemRoot"].flatMap((k) =>
    process.env[k] ? [[k, process.env[k]]] : [],
  ),
);
if (mode !== "offline") {
  const ids =
    args[0] === "--dry-live"
      ? holdout
        ? "reserved-a,reserved-b,reserved-c"
        : "small-win,wrong-ingredient,detail"
      : args[0].slice(args[0].indexOf("=") + 1);
  const list = ids.split(",");
  const allowed = holdout ? /^reserved-[a-f]$/ : /^(small-win|running-bit|wrong-ingredient|bad-day|detail)$/;
  if (!pattern.test(ids) || list.some((id) => !allowed.test(id)) || list.length !== new Set(list).size)
    fail("Only one to three distinct pre-reviewed cases from the selected bank are allowed.");
  env.MAYA_QA_IDS = ids;
  env.MAYA_QA_CAP = mode === "paid" ? args[1].slice("--max-usd=".length) : "1.00";
  if (Number(env.MAYA_QA_CAP) < 0.01) fail("A positive per-run budget is required.");
}
if (mode === "paid") {
  const approval = "approved-for-fictional-threads";
  if (process.env.MAYA_QA_PAID !== approval || !process.env.MAYA_QA_TEST_KEY?.trim())
    fail("Paid mode needs explicit approval and a scoped test key.");
  env.MAYA_QA_PAID = approval;
  env.MAYA_QA_ONE_RUN_TOKEN = process.env.MAYA_QA_TEST_KEY;
}
const directory = mkdtempSync(join(tmpdir(), "maya-conversation-"));
chmodSync(directory, 0o700);
const child = spawnSync(
  process.execPath,
  [
    "node_modules/vitest/vitest.mjs",
    "run",
    "--config",
    "tests/beta/conversation/" + (mode === "paid" ? "paid" : "offline") + ".config.ts",
    "--maxWorkers=1",
    "--minWorkers=1",
    "--no-color",
  ],
  {
    env: {
      ...env,
      CI: "1",
      TZ: "UTC",
      MAYA_QA_MODE: mode,
      MAYA_QA_BANK: holdout ? "holdout" : "core",
      MAYA_QA_DIRECTORY: directory,
    },
    cwd: fileURLToPath(new URL("../../", import.meta.url)),
    encoding: "utf8",
    timeout: mode === "paid" ? 535_000 : 260_000,
    maxBuffer: 2 ** 22,
  },
);
const complete = !child.error && child.status === 0;
const file = join(directory, complete ? "summary.json" : "incomplete.json");
if (!existsSync(file))
  fail(
    "Assessment interrupted. Private output directory " +
      directory +
      (mode === "paid" ? ". Verify provider charges before any further comparison." : ""),
  );
const summary = JSON.parse(readFileSync(file, "utf8"));
const unscored = Object.values(summary.votes ?? {}).some((v) => v.result === "unscored");
const deliveryChecksPassed =
  complete && summary.counts.criticalTurns === 0 && summary.counts.totals.missingRequired === 0;
console.log(
  JSON.stringify({ complete, deliveryChecksPassed, requiresHumanRead: true, directory, ...summary }, null, 2),
);
if (!deliveryChecksPassed || unscored) process.exitCode = 1;
