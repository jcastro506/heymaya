#!/usr/bin/env node
/** Pure offline scenario tool. Reads command arguments only. */
import { pathToFileURL } from "node:url";
import { DEFAULTS } from "./inputs.mjs";
import { forecast } from "./model.mjs";
import { definedCases, renderReport, renderSingle } from "./report.mjs";
import { check } from "./units.mjs";

export function parse(args) {
  const options = {};
  let json = false;
  for (const arg of args) {
    if (arg === "--json") {
      check(!json, "Duplicate output option");
      json = true;
      continue;
    }
    const item = /^--([a-zA-Z]+)=(.+)$/.exec(arg);
    check(item && Object.hasOwn(DEFAULTS, item[1]), "Unsupported option. Run with --help.");
    const [, key, raw] = item;
    check(!Object.hasOwn(options, key), "Duplicate assumption");
    const type = typeof DEFAULTS[key];
    if (type === "number" || key === "phoneQuote") {
      check(/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(raw), "Expected a non-negative decimal");
      options[key] = Number(raw);
    } else if (type === "boolean") {
      check(["true", "false"].includes(raw), "Expected true or false");
      options[key] = raw === "true";
    } else options[key] = raw;
  }
  return { options, json };
}

export function run(args) {
  if (args.length === 1 && args[0] === "--help")
    return [
      "node scripts/beta/economics/index.mjs [--json] [--name=value ...]",
      "No overrides prints the sensitivity tables. Any override runs a single forecast.",
      "Use --channel=pilot for a free 5/15/50-seat rollout. See docs/beta/ECONOMICS.md.",
      "Fractions run from 0 to 1. Currency is USD. Numeric overrides never read an account.",
      "Channel options include apple15, apple30, stripe, pilot. Use --phoneQuote for the full monthly phone bill.",
      "Overlap options are high, low, none. Quiet options are steady, recent, active. Cadence is current or conserve.",
      "Profile options are mixed, light, typical, heavy, spike, tail. Credit packs are retail or bulk.",
      "Test text-only routing with --textModel=glm|gptoss|deepseek --textShare=0.25 --textRedo=0.2. No live changes.",
      "Paid scenario defaults",
      JSON.stringify(DEFAULTS, null, 2),
    ].join("\n");
  const { options, json } = parse(args);
  if (Object.keys(options).length) {
    const r = forecast(options);
    return json ? JSON.stringify(r, null, 2) : renderSingle(r);
  }
  const report = definedCases();
  return json ? JSON.stringify(report, null, 2) : renderReport(report);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.stdout.write(run(process.argv.slice(2)) + "\n");
  } catch (error) {
    console.error(error instanceof RangeError ? error.message : "Forecast failed");
    process.exitCode = 1;
  }
}
