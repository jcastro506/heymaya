/**
 * Usage: node scripts/beta/local/check-opportunities.mjs "$DIR" --official
 * Refuses nonlocal projects. Visits the reviewed official public routes
 * through the isolated backend, never opens Gmail and never submits anything.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { opportunityRun } from "./opportunityRun.mjs";

const [dir, mode, ...extra] = process.argv.slice(2);
if (!dir || mode !== "--official" || extra.length) throw Error("Expected an isolated local directory and --official");
const cli = fileURLToPath(new URL("../local-backend.mjs", import.meta.url));
const call = (name, args = {}) => {
  const text = execFileSync(
    process.execPath,
    [cli, "cli", dir, "run", name, JSON.stringify(args), "--identity", '{"subject":"qa_deals_fixture"}'],
    { encoding: "utf8", timeout: 60000, stdio: ["ignore", "pipe", "inherit"] },
  );
  return JSON.parse(text);
};
const report = await opportunityRun({
  seed: () => call("qaOpportunities:seed"),
  read: () => call("ui:opportunities"),
  change: (args) => call("partnerships/opportunities:update", args),
  say: (body) => call("qaOpportunities:say", { body }),
  audit: () => call("qaOpportunities:audit"),
  wait: () => wait(300),
});
console.log(JSON.stringify(report, null, 2));
if (report.unavailable.length) process.exitCode = 2;
