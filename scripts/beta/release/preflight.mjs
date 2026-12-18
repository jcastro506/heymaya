import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  cli,
  compare,
  endpoint,
  installed,
  root,
  scope,
  target,
} from "./contracts.mjs";
import { localMetadata } from "./local.mjs";

const sha = (value) =>
  typeof value === "string" && /^[0-9a-f]{40}$/.test(value);
const branches = ["codex/maya-creator-beta", "staging"];
const read = (path) => readFileSync(root + path, "utf8");
const git = (...args) => {
  const r = spawnSync(
    "git",
    ["--no-optional-locks", "-c", "core.fsmonitor=false", ...args],
    {
      cwd: root,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        GIT_NO_LAZY_FETCH: "1",
        GIT_TERMINAL_PROMPT: "0",
      },
      timeout: 10000,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  return r.status === 0 ? r.stdout.trim() : null;
};

export function configuration({
  release = read("apps/ios/Config/Release.xcconfig"),
  debug = read("apps/ios/Config/Debug.xcconfig"),
  project = read("apps/ios/project.yml"),
  vercel = read("vercel.json"),
  staging = read("scripts/convex-staging.sh"),
  runner = read("scripts/beta/release/staging.mjs"),
  alias = read("scripts/convex-deploy.sh"),
  auth = read("convex/auth.config.ts"),
} = {}) {
  const url = (text) => {
    const matches = [...text.matchAll(/^\s*MAYA_CONVEX_URL\s*=\s*(\S+)\s*$/gm)];
    return matches.length === 1 ? matches[0][1].replace("/$()/", "//") : null;
  };
  const deployments = JSON.parse(vercel).git?.deploymentEnabled;
  const [definitions, schemes] = project.split("\nschemes:\n");
  const targets =
    definitions.split("\ntargets:\n")[1]?.split(/\n(?=  \w+:)/) ?? [];
  return {
    pinnedCli: installed() === cli,
    releaseTargetsStaging: url(release) === endpoint,
    pinnedDebug:
      url(debug) === "https://impressive-roadrunner-997.convex.cloud",
    appScheme:
      !!schemes &&
      /^  Maya:$/m.test(schemes) &&
      /^        Maya: all$/m.test(schemes),
    allThreeBundles:
      /^  Release: Config\/Release\.xcconfig$/m.test(project) &&
      !/^\s*MAYA_CONVEX_URL:/m.test(project) &&
      ["Maya", "MayaShare", "MayaWidget"].every((name) =>
        targets.some(
          (t) =>
            t.startsWith("  " + name + ":\n") &&
            /^\s*MayaConvexURL: \$\(MAYA_CONVEX_URL\)$/m.test(t),
        ),
      ),
    namedDevScript:
      staging.includes('scripts/beta/release/staging.mjs" publish') &&
      alias.includes('/convex-staging.sh"') &&
      /selection\s*=\s*"dev:"\s*\+\s*target/.test(runner) &&
      /"dev",\s*"--once"/.test(runner) &&
      !/"deploy",\s*"--yes"/.test(runner) &&
      endpoint === "https://" + target + ".convex.cloud",
    issuerTemplate:
      auth.includes("process.env.CLERK_JWT_ISSUER_DOMAIN") &&
      auth.includes('applicationID: "convex"'),
    separateWebBranches:
      deployments?.["*"] === false &&
      deployments.staging === true &&
      deployments.main === true &&
      Object.keys(deployments).length === 3,
  };
}

export function checkout() {
  const branch = git("branch", "--show-current");
  const allowed = branches.includes(branch);
  const head = git("rev-parse", "--verify", "HEAD");
  const staging = git("rev-parse", "--verify", "refs/remotes/origin/staging");
  return {
    branch: allowed ? branch : "unapproved",
    head,
    staging,
    matchesOrigin:
      allowed &&
      !!head &&
      head === git("rev-parse", "--verify", "refs/remotes/origin/" + branch),
    containsStaging:
      !!staging &&
      !!head &&
      git("merge-base", "--is-ancestor", staging, head) !== null,
    clean: git("status", "--porcelain", "--untracked-files=normal") === "",
  };
}

export function pinFailures(state, options) {
  return Object.entries({
    allowedBranch: branches.includes(state.branch),
    pinnedCandidate: sha(options.candidate) && options.candidate === state.head,
    pinnedStaging: sha(options.base) && options.base === state.staging,
    matchesOrigin: state.matchesOrigin,
    containsStaging: state.containsStaging,
    clean: state.clean,
  })
    .filter(([, ok]) => !ok)
    .map(([name]) => name);
}

// The Vercel branch and deployed Convex revision can be different.
// Presence of tracked source proves neither a successful release nor recovery.
export function rollback(
  web,
  backend,
  exists = (ref, path) =>
    git("cat-file", "-t", ref + "^{commit}:" + path) === "blob",
) {
  const present = (ref, paths) =>
    sha(ref) && paths.every((path) => exists(ref, path));
  return {
    webSource: present(web, [
      "vercel.json",
      "package-lock.json",
      "app/page.tsx",
    ]),
    backendSource: present(backend, [
      "convex/schema.ts",
      "convex/auth.config.ts",
      "package-lock.json",
    ]),
    stagingRecoveryEntry: read("scripts/rollback.sh").includes(
      'scripts/beta/release/staging.mjs" recover --restore',
    ),
    detachedGuardConflict:
      read("scripts/rollback.sh").includes("worktree add --detach") &&
      read("scripts/convex-deploy.sh").includes(
        'allowed_branches="creator staging"',
      ),
    deploymentHistory: "unverified",
    recovery: "unverified",
  };
}

async function readSnapshot() {
  // A CLI startup can be slower than the local check. On macOS, a synchronous
  // read of a non-blocking pipe can return EAGAIN before the first byte.
  let encoded = "";
  for await (const chunk of process.stdin.setEncoding("utf8")) {
    encoded += chunk;
    if (encoded.length > 65536) throw Error("Oversize staging snapshot");
  }
  return JSON.parse(encoded);
}

async function main() {
  const { values } = parseArgs({
    options: {
      candidate: { type: "string" },
      base: { type: "string" },
      "web-base": { type: "string" },
      "backend-base": { type: "string" },
      compare: { type: "boolean" },
    },
  });
  if (values.compare && process.stdin.isTTY)
    throw Error("Pipe a filtered snapshot");
  const state = checkout();
  const config = configuration();
  const issues = [
    ...pinFailures(state, values),
    ...Object.keys(config).filter((k) => !config[k]),
  ];
  const local = localMetadata();
  const differences = values.compare
    ? compare(local, await readSnapshot())
    : null;
  if (differences && Object.keys(differences).length)
    issues.push("signatureMismatch");
  const fallback = rollback(values["web-base"], values["backend-base"]);
  if (values["web-base"] !== undefined && !fallback.webSource)
    issues.push("missingWebRollbackSource");
  if (values["backend-base"] !== undefined && !fallback.backendSource)
    issues.push("missingBackendRollbackSource");
  console.log(
    JSON.stringify(
      {
        check: issues.length
          ? "blocked"
          : differences
            ? "checked signatures match"
            : "offline checks passed",
        issues,
        state,
        config,
        endpoint,
        functions: Object.keys(scope).length,
        withoutReturnValidator: Object.keys(scope).filter(
          (k) => local.signatures[k].returns === null,
        ),
        differences,
        rollback: fallback,
        releaseApproved: false,
      },
      null,
      2,
    ),
  );
  if (issues.length) process.exitCode = 1;
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    await main();
  } catch {
    console.error(
      "Unable to assess the local candidate or read a current, approved staging snapshot.",
    );
    process.exitCode = 2;
  }
}
