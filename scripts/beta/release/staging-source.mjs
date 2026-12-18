import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { root, cli } from "./contracts.mjs";

export const sha = (value) => typeof value === "string" && /^[0-9a-f]{40}$/.test(value);
const safePath = dirname(process.execPath) + ":/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin";
export const isolated = { PATH: safePath, CI: "1", NO_COLOR: "1", DO_NOT_TRACK: "1" };
export const child = {
  cwd: root,
  timeout: 30_000,
  maxBuffer: 32 * 1024 * 1024,
  stdio: ["pipe", "pipe", "pipe"],
  env: isolated,
};
export function git(args, input) {
  return execFileSync("git", ["--no-optional-locks", "--no-replace-objects", "-c", "core.fsmonitor=false", ...args], {
    ...child,
    input,
    env: {
      ...isolated,
      GIT_NO_LAZY_FETCH: "1",
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
    },
  });
}

const helpers = ["lib/appLink.ts", "lib/siteEvents.ts", "lib/siteProof.ts"];
const files = new Set([
  "package-lock.json",
  "convex/tsconfig.json",
  ...helpers,
  "convex/integrations/scrapeCreators/fixtures.recorded.json",
  "convex/integrations/scrapeCreators/fixtures.spec.json",
]);

// Use regular Git blobs only. No checkout, archive filters, local overrides,
// test harness, app, credentials, release scripts or npm lifecycle scripts.
export function included(path) {
  if (files.has(path)) return true;
  if (!path.startsWith("convex/")) return false;
  if (path === "convex/test.setup.ts" || path.endsWith(".test.ts") || path.includes("/__tests__/")) return false;
  const segments = path.split("/");
  if (!segments.every((p) => /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(p) && p !== "node_modules"))
    throw Error("Unsafe path");
  if (/\.(?:js|ts)$/.test(path)) return true;
  if (/\.(?:mjs|cjs|tsx|jsx|mts|cts)$/.test(path)) throw Error("Review new source format");
  return false;
}

function objects(revision) {
  if (!sha(revision)) throw Error("Unpinned revision");
  const listing = git([
    "ls-tree",
    "-rz",
    "--full-tree",
    revision,
    "--",
    "convex",
    "convex.json",
    "package-lock.json",
    ...helpers,
  ]);
  const rows = [];
  const excluded = { testFiles: 0, otherBackendFiles: 0 };
  for (const item of listing.toString().split("\0")) {
    if (!item) continue;
    const [header, ...rest] = item.split("\t");
    const [mode, kind, id] = header.split(" ");
    const path = rest.join("\t");
    if ((mode !== "100644" && mode !== "100755") || kind !== "blob" || !sha(id) || path === "convex.json")
      throw Error("Review non-file or custom project configuration");
    if (included(path)) rows.push({ path, id });
    else if (path.includes("/__tests__/") || path.endsWith(".test.ts") || path === "convex/test.setup.ts")
      excluded.testFiles++;
    else excluded.otherBackendFiles++;
  }
  for (const file of [
    "package-lock.json",
    "convex/tsconfig.json",
    "convex/auth.config.ts",
    "convex/schema.ts",
    "convex/http.ts",
    "convex/crons.ts",
    "convex/_generated/api.js",
    "convex/_generated/server.js",
  ])
    if (!rows.some((r) => r.path === file)) throw Error("Incomplete backend");
  return { rows, excluded };
}

export function differences(current, source) {
  if (!sha(current) || !sha(source)) throw Error("Unpinned revisions");
  const id = (rev, path) =>
    git(["rev-parse", "--verify", rev + ":convex/" + path])
      .toString()
      .trim();
  const changed = (path) => current !== source && id(current, path) !== id(source, path);
  return { schemaChanged: changed("schema.ts"), cronFileChanged: changed("crons.ts") };
}

function packages(locked) {
  const dependencies = {};
  for (const name of ["convex", "convex-helpers", "stripe", "zod", "typescript"]) {
    const version = locked.packages["node_modules/" + name]?.version;
    const installed = JSON.parse(readFileSync(join(root, "node_modules", name, "package.json"), "utf8")).version;
    if (!version || version !== installed || (name === "convex" && version !== cli)) throw Error("Dependency mismatch");
    dependencies[name] = version;
  }
  return JSON.stringify({ name: "maya-staging", private: true, dependencies });
}

function materialize(revision, dir) {
  const { rows, excluded } = objects(revision);
  const batch = git(["cat-file", "--batch"], rows.map((r) => r.id + "\n").join(""));
  let at = 0;
  const hash = createHash("sha256");
  for (const { path, id } of rows) {
    const end = batch.indexOf(10, at);
    if (end < 0) throw Error("Missing object");
    const [object, kind, length] = batch.toString("ascii", at, end).split(" ");
    const size = Number(length);
    if (object !== id || kind !== "blob" || !Number.isSafeInteger(size) || size < 0 || batch[end + 1 + size] !== 10)
      throw Error("Bad source frame");
    const data = batch.subarray(end + 1, end + 1 + size);
    at = end + 2 + size;
    const lock = path === "package-lock.json";
    const file = join(dir, lock ? "package.json" : path);
    const content = lock ? Buffer.from(packages(JSON.parse(data.toString()))) : data;
    hash.update((lock ? "package.json" : path) + "\0" + content.length + "\0").update(content);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, content, { flag: "wx", mode: 0o600 });
  }
  if (at !== batch.length) throw Error("Extra data");
  symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "dir");
  return {
    revision,
    files: rows.length,
    backendSha256: hash.digest("hex"),
    excluded,
    neverCopied: [
      "working tree changes",
      "environment files",
      "application bundles",
      "repository metadata",
      "npm scripts",
    ],
  };
}

export function withSource(revision, operation) {
  const dir = mkdtempSync(join(realpathSync("/tmp"), "maya-stage-"));
  try {
    return operation(dir, materialize(revision, dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function typecheck(dir, run = execFileSync) {
  run(
    process.execPath,
    [join(root, "node_modules/typescript/bin/tsc"), "--noEmit", "--incremental", "false", "-p", "convex/tsconfig.json"],
    { ...child, cwd: dir, timeout: 180_000, env: isolated },
  );
}
