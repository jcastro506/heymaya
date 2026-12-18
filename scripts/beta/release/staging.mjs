import { inspect, registration } from "./schema.mjs";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { cli, endpoint, installed, root, target } from "./contracts.mjs";
import { capture } from "./read-staging.mjs";
import {
  child,
  differences,
  git,
  isolated,
  sha,
  typecheck,
  withSource,
} from "./staging-source.mjs";

const selection = "dev:" + target;
class Refusal extends Error {}
function requireCheck(ok, message) {
  if (!ok) throw new Refusal(message);
}

export function parse(args, shell) {
  const [operation, ...pairs] = args;
  const options = new Map();
  requireCheck(
    operation === "publish" || operation === "recover",
    "Expected publish or recover.",
  );
  for (let i = 0; i < pairs.length; i += 2) {
    const name = pairs[i],
      value = pairs[i + 1];
    requireCheck(
      ["--candidate", "--restore", "--apply"].includes(name) &&
        !options.has(name) &&
        !!value,
      "Unexpected, repeated or incomplete staging option.",
    );
    options.set(name, value);
  }
  const candidate = options.get("--candidate");
  const restore = options.get("--restore");
  const apply = options.has("--apply");
  requireCheck(
    sha(candidate),
    "Pin the current origin/staging revision with --candidate and its full commit ID.",
  );
  requireCheck(
    operation === "recover"
      ? sha(restore) && restore !== candidate
      : restore === undefined,
    "Recovery requires a distinct earlier commit pinned with --restore.",
  );
  requireCheck(
    !apply || options.get("--apply") === target,
    "Only the named staging deployment can be selected.",
  );
  requireCheck(
    ![
      "MODEL_FAKE",
      "EVAL_FAKES",
      "MAYA_QA_ONLY",
      "MAYA_NATIVE_RUN",
      "SCRAPE_FIXTURES",
      "CLAW_FAKE",
      "FRAMES_FAKE_FAIL",
    ].some((k) => shell[k]) &&
      ![shell.LLM_PROVIDER, shell.MODEL_PROVIDER].some((v) =>
        /^(fake|mock|stub)$/i.test(v ?? ""),
      ),
    "Remove fake model and fixture settings before running the staging wrapper.",
  );
  requireCheck(
    !apply || isAbsolute(shell.HOME ?? ""),
    "An existing local CLI login is required.",
  );
  return { operation, candidate, source: restore ?? candidate, apply };
}

// The current checkout need not be switched to an earlier branch. The bytes
// always come from the full pinned object IDs, never from the working tree.
export function pins(plan, read = git) {
  requireCheck(
    installed() === cli,
    "Install the reviewed Convex CLI version before continuing.",
  );
  const ref = read([
    "rev-parse",
    "--verify",
    "refs/remotes/origin/staging^{commit}",
  ])
    .toString()
    .trim();
  requireCheck(
    ref === plan.candidate,
    "The local origin/staging ref differs from the reviewed commit.",
  );
  if (plan.operation === "recover") {
    try {
      read(["merge-base", "--is-ancestor", plan.source, plan.candidate]);
    } catch {
      throw new Refusal(
        "The recovery commit must be in the reviewed staging history.",
      );
    }
  }
}

// No shell, arbitrary command, alternate credential or implicit production
// selector. The CLI can update only its disposable project's local config.
export function push(dir, home, run) {
  const selector = join(dir, "staging.selector");
  writeFileSync(selector, "CONVEX_DEPLOYMENT=" + selection + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  run(
    process.execPath,
    [
      join(root, "node_modules/convex/bin/main.js"),
      "dev",
      "--once",
      "--env-file",
      selector,
      "--codegen",
      "disable",
      "--typecheck",
      "enable",
      "--tail-logs",
      "disable",
    ],
    {
      ...child,
      cwd: dir,
      env: { ...isolated, HOME: home, CONVEX_DEPLOYMENT: selection },
      timeout: 300_000,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
}

const live = {
  compatibility: (current, restore) =>
    inspect(registration(current), registration(restore)),
  pins,
  withSource,
  typecheck,
  differences,
  verify: (home) => capture(["--metadata-only"], execFileSync, home).url,
  tip: () =>
    git(["ls-remote", "--exit-code", "--refs", "origin", "refs/heads/staging"])
      .toString()
      .trim(),
  apply: (dir, home) => push(dir, home, execFileSync),
};

export function stage(args, shell, ops = live) {
  const plan = parse(args, shell);
  let phase = "local staging history";
  try {
    ops.pins(plan);
    phase = "pinned backend source and installed dependencies";
    return ops.withSource(plan.source, (dir, proof) => {
      requireCheck(proof.revision === plan.source, "Source revision changed.");
      phase = "isolated backend typecheck";
      ops.typecheck(dir);
      const review =
        plan.operation === "recover"
          ? ops.compatibility(plan.candidate, plan.source)
          : null;
      const result = {
        operation: plan.operation,
        candidate: plan.candidate,
        target: selection,
        ...proof,
        ...(plan.operation === "recover"
          ? {
              versusStagingTip: ops.differences(plan.candidate, plan.source),
              dataCompatibility: "requires independent review",
              incompatibleDocuments: review.documents,
              removedIndexes: review.indexes,
              validationChanged: review.schemaValidationChanged,
            }
          : {}),
      };
      if (!plan.apply) return { ...result, status: "offline plan only" };
      if (review)
        requireCheck(
          !review.documents.length &&
            !review.indexes.length &&
            !review.schemaValidationChanged,
          "This source can reject current data or remove indexes. Keep the expanded schema and publish a compatible repair.",
        );
      phase = "read-only staging endpoint check";
      requireCheck(
        ops.verify(shell.HOME) === endpoint,
        "Unexpected deployment endpoint.",
      );
      phase = "remote staging branch verification";
      requireCheck(
        ops.tip() === plan.candidate + "\trefs/heads/staging",
        "The remote staging tip changed.",
      );
      phase =
        "staging push or cleanup. Check deployment history before retrying";
      ops.apply(dir, shell.HOME);
      return { ...result, status: "staging CLI completed, verify separately" };
    });
  } catch (e) {
    if (e instanceof Refusal) throw e;
    // Never relay child output, which could contain local paths or credentials.
    throw new Refusal("Failed during " + phase + ".");
  }
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    console.log(
      JSON.stringify(stage(process.argv.slice(2), process.env), null, 2),
    );
  } catch (e) {
    console.error(
      e instanceof Refusal ? e.message : "Staging command failed.",
      "See docs/beta/STAGING.md.",
    );
    process.exitCode = 1;
  }
}
