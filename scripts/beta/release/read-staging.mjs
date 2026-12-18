import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { cli, installed, root, summarize, target } from "./contracts.mjs";

// No arbitrary CLI flags, env files, deployment aliases, application
// functions, output files or child diagnostics in the metadata path.
export function capture(args, run, home) {
  if (args.length !== 1 || args[0] !== "--metadata-only" || installed() !== cli || !home) throw Error("Refused");
  const result = run(
    process.execPath,
    [root + "node_modules/convex/bin/main.js", "function-spec", "--deployment", target, "--env-file", "/dev/null"],
    {
      cwd: root,
      env: { HOME: home, CI: "1", NO_COLOR: "1", DO_NOT_TRACK: "1" },
      timeout: 30_000,
      maxBuffer: 16 * 1024 * 1024,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  return summarize(JSON.parse(result));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    console.log(JSON.stringify(capture(process.argv.slice(2), execFileSync, process.env.HOME)));
  } catch {
    console.error("No staging metadata exported. Check the flag, pinned CLI, existing login and named deployment.");
    process.exitCode = 1;
  }
}
