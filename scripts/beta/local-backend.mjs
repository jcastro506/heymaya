/**
 * A disposable copy of Maya with real Convex indexes, limits and scheduling.
 * No cloud credentials, local secrets or recurring jobs enter the copy.
 * Run "node scripts/beta/local-backend.mjs start". Keep it running. Use
 * "node scripts/beta/local-backend.mjs refresh DIR" to copy new source.
 * "native" uses a different, single-use directory for Clerk dev sign-in.
 * See local/NATIVE.md. The ordinary cli and refresh commands cannot target it.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, basename, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { copyAppSources } from "./local/copyAppSources.mjs";

const root = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
const [mode = "start", directory, ...args] = process.argv.slice(2);
if (mode === "native") {
  if (directory !== undefined) throw Error("The native rehearsal always creates a fresh directory");
  const { startNative } = await import("./local/native.mjs");
  process.exit(await startNative(root, process.env.MAYA_QA_CLERK_ISSUER));
}
const marker = ".maya-test-only";
const fresh = mode === "start" && !directory;
const temp = realpathSync(tmpdir());
const dir = fresh ? mkdtempSync(join(temp, "maya-local-")) : realpathSync(directory);
if (fresh) writeFileSync(join(dir, marker), root, { mode: 0o600 });
if (dirname(dir) !== temp || !basename(dir).startsWith("maya-local-") || readFileSync(join(dir, marker), "utf8") !== root)
  throw Error("Not an isolated Maya test directory");
const backend = join(dir, "convex");
const home = join(dir, "home");
const project = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const env = {
  HOME: home,
  PATH: process.env.PATH,
  TMPDIR: temp,
  LANG: "en_US.UTF-8",
  CONVEX_AGENT_MODE: "anonymous",
  DO_NOT_TRACK: "1",
};
const cmd = join(root, "node_modules/convex/bin/main.js");
if (fresh) {
  mkdirSync(home);
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ private: true, name: "maya-qa", dependencies: project.dependencies }),
  );
  symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "dir");
  console.log("Local test directory", dir);
}
if (!fresh && existsSync(join(dir, ".env.local"))) {
  const text = readFileSync(join(dir, ".env.local"), "utf8");
  if (!/^CONVEX_DEPLOYMENT=anonymous:/m.test(text) || /CONVEX_(?:DEPLOY_KEY|SELF_HOSTED)/m.test(text))
    throw Error("Expected a local anonymous deployment");
}
if (mode === "start" || mode === "refresh") {
  copyAppSources(root, dir);
  cpSync(join(root, "convex"), backend, {
    recursive: true,
    filter: (path) => {
      const name = basename(path);
      return (
        !name.startsWith(".") &&
        !name.includes(" ") &&
        !name.endsWith(".test.ts") &&
        !["__tests__", "crons.ts", "auth.config.ts"].includes(name)
      );
    },
  });
  writeFileSync(join(backend, "crons.ts"), 'import {cronJobs} from "convex/server"; export default cronJobs();\n');
  writeFileSync(join(backend, "auth.config.ts"), "export default {providers:[]};\n");
  for (const name of readdirSync(join(root, "scripts/beta/local"))) {
    if (!name.endsWith(".ts.template") || name.startsWith("qaNative")) continue;
    cpSync(join(root, "scripts/beta/local", name), join(backend, name.slice(0, -9)));
  }
  if (mode === "refresh") process.exit(0);
} else if (
  mode !== "cli" ||
  !["run", "env", "data", "logs"].includes(args[0]) ||
  args.some((a) => /^--(prod|deployment|env-file|admin|url|preview)/.test(a))
)
  throw Error("Expected a local test command");
const child = spawn(
  process.execPath,
  [cmd, ...(mode === "start" ? ["dev", "--typecheck", "disable", "--codegen", "disable"] : args)],
  { cwd: dir, env, stdio: "inherit" },
);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => process.exit(code ?? (signal === "SIGINT" ? 0 : 1)));
