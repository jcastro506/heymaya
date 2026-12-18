#!/usr/bin/env node
// The runner only takes a mode. No input paths, phone numbers, text, URLs,
// model overrides, webhook secrets or deployment credentials are accepted.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
if (args.length > 1 || args.some(x => !["--clips","--live"].includes(x))) {
  console.error("Usage: node scripts/beta/drafts/run.mjs [--clips | --live]");
  process.exit(2);
}
const live = args[0] === "--live";
const env = Object.fromEntries(["PATH","TMPDIR","TMP","TEMP","SystemRoot"].flatMap(k => process.env[k] ? [[k,process.env[k]]] : []));
if (live) {
  const google = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY;
  const router = process.env.OPENROUTER_API_KEY;
  if (!google?.trim() || !router?.trim()) {
    console.error("Live mode requires explicit Gemini and OpenRouter keys in the parent environment.");
    process.exit(2);
  }
  env.STUDIO_GOOGLE = google;
  env.STUDIO_ROUTER = router;
}
const out = mkdtempSync(join(tmpdir(),"maya-drafts-"));
console.log("Studio files",out);
if (args[0] === "--clips") {
  const { makeFixtures } = await import("./fixtures.mjs");
  await makeFixtures(out);
} else {
  const result = spawnSync(process.execPath, [
    "node_modules/vitest/vitest.mjs","run","--config","tests/beta/drafts/studio.config.ts",
    "--maxWorkers=1","--minWorkers=1","--no-color",
  ], {
    cwd: fileURLToPath(new URL("../../../",import.meta.url)), encoding:"utf8", timeout:240_000,
    env:{...env,CI:"1",TZ:"UTC",STUDIO_MODE:live?"live":"offline",STUDIO_OUT:out},
  });
  const path = join(out,"review.json");
  if (existsSync(path)) {
    const { mode, checks, costs, elapsedMs, assessment } = JSON.parse(readFileSync(path,"utf8"));
    const knownUsd=mode==="live" && costs.length && costs.every(c=>c.usd!==null)
      ? costs.reduce((sum,c)=>sum+c.usd,0) : null;
    console.log(JSON.stringify({mode,checks,calls:costs.length,knownUsd,elapsedMs,assessment,requiresHumanRead:true},null,2));
  }
  if (!existsSync(path) || result.status!==0) {
    if (!live) console.error(result.stdout, result.stderr);
    console.error(live ? "Review incomplete or guard failed. Check the report and provider usage before retrying." : "Offline rehearsal failed.");
    process.exitCode=1;
  }
}
