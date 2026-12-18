#!/usr/bin/env node
/** Run offline. Each cohort gets a separate Vitest process, in-memory database,
 * clock, synthetic sign-in subjects and delivery capture. stdout is aggregate
 * JSON and stderr reports progress. Nothing is persisted by the runner. */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("../../", import.meta.url));
const args = process.argv.slice(2);
const single = args[0]?.match(/^--cohort=(\d{1,2})$/);
if (args.length && (args.length !== 1 || !single || Number(single[1]) >= 20)) {
  throw Error("Use node scripts/beta/journeys.mjs [--cohort=0..19]");
}
const env = Object.fromEntries(
  ["HOME", "PATH", "USER", "TMPDIR", "TMP", "TEMP", "SystemRoot"].flatMap((k) =>
    process.env[k] ? [[k, process.env[k]]] : [],
  ),
);
function test(file, cohort) {
  const r = spawnSync(
    process.execPath,
    [
      "node_modules/vitest/vitest.mjs",
      "run",
      "tests/beta/journeys/" + file + ".test.ts",
      "--maxWorkers=1",
      "--minWorkers=1",
      "--no-color",
      ...(file !== "cohort" ? ["--reporter=json"] : []),
    ],
    {
      cwd: root,
      encoding: "utf8",
      env: { ...env, CI: "1", TZ: "UTC", ...(cohort === undefined ? {} : { MAYA_JOURNEY_COHORT: String(cohort) }) },
      timeout: 920_000,
      maxBuffer: 2 ** 22,
    },
  );
  if (r.error) throw r.error;
  if (r.status !== 0) {
    // Inputs in these files are synthetic. Keep raw rows out of the aggregate report.
    if (file !== "cohort") {
      try {
        const { testResults } = JSON.parse(r.stdout);
        for (const suite of testResults)
          for (const failure of suite.assertionResults) {
            if (failure.status === "failed") console.error("Failed signed test", failure.title);
          }
      } catch {
        console.error("Transport suite failed to produce a report");
      }
    } else {
      console.error(
        (r.stdout + "\n" + r.stderr)
          .split("\n")
          .filter((line) => /Error:|FAIL|→|^ ❯ (tests|convex)\//.test(line))
          .slice(-18)
          .join("\n"),
      );
    }
    const replay =
      cohort === undefined
        ? "node_modules/.bin/vitest run tests/beta/journeys/" + file + ".test.ts"
        : "node scripts/beta/journeys.mjs --cohort=" + cohort;
    throw Error("Reproduce using " + replay);
  }
  return r.stdout;
}
function combine(target, next) {
  for (const [k, v] of Object.entries(next)) {
    if (typeof v === "object" && v !== null) {
      combine((target[k] ??= {}), v);
    } else {
      assert(Number.isSafeInteger(v) && v >= 0, "invalid metric");
      target[k] = k.startsWith("max") ? Math.max(target[k] ?? 0, v) : (target[k] ?? 0) + v;
    }
  }
}

const indices = single ? [Number(single[1])] : Array.from({ length: 20 }, (_, i) => i);
const seeds = [],
  totals = {};
for (const i of indices) {
  const raw = test("cohort", i);
  const line = raw.split("\n").find((line) => line.startsWith("MAYA_COHORT_RESULT "));
  assert(line, "cohort report missing");
  const { cohort, seed, counts } = JSON.parse(line.slice("MAYA_COHORT_RESULT ".length));
  assert.equal(cohort, i);
  assert(!seeds.includes(seed));
  seeds.push(seed);
  combine(totals, counts);
  console.error(
    "Passed cohort " + i + " · seed " + seed + " · " + totals.creators + " creators · " + totals.creatorDays + " days",
  );
}
assert.equal(totals.creatorDays, indices.length * 50 * 28);
assert.equal(totals.cohorts, indices.length);
assert.equal(totals.capacityChecks, indices.length * 2);
assert.equal(totals.signedEvents, totals.inboundRows + totals.duplicateEvents);
assert.equal(totals.contactAttempts, totals.deliveredFinds + totals.heldAtAdmission + totals.heldAtDispatch);
assert.equal(
  totals.answeredMessages + totals.setupMessages + totals.queuedFinds + totals.requestedReminders + totals.inboundRows,
  totals.settledJobs + totals.paired + totals.stopped,
);
assert.equal(totals.unexpectedNetwork + totals.failedJobs, 0);
assert.equal(totals.creators, indices.length * 50);
assert.equal(totals.adultRequired, totals.creators);
assert.equal(totals.closedChecks, indices.length);
assert.equal(totals.signedOutChecks, indices.length * 2);
assert.equal(totals.purged, indices.length);
assert.equal(totals.exports, indices.length);
assert.equal(totals.paired + totals.unpaired, totals.creators);
assert.equal(totals.stopReceipts, totals.stopped);
assert.equal(totals.duplicateStartsBlocked, totals.queuedFinds);
assert.equal(totals.holds.other ?? 0, 0);
assert(totals.plannedByText > 0 && totals.plannedInApp > 0);
assert.equal(totals.plannedByText + totals.plannedInApp, totals.firstShoots);
const initial = JSON.parse(test("firstText"));
assert(
  initial.success && initial.numPassedTests > 0 && initial.numPassedTests === initial.numTotalTests,
  "first exchange failed or skipped",
);
const transport = JSON.parse(test("transport"));
assert(transport.success && transport.numPassedTests > 0);
assert.equal(transport.numPassedTests, transport.numTotalTests, "unsigned or skipped transport test");
console.error("Passed " + transport.numPassedTests + " signed phone, failure and account checks");
process.stdout.write(
  JSON.stringify(
    {
      mode: "offline",
      revision: 4,
      seeds,
      totals,
      openingTests: initial.numPassedTests,
      transportTests: transport.numPassedTests,
    },
    null,
    2,
  ) + "\n",
);
