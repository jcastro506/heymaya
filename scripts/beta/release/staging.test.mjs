import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { root, endpoint, target } from "./contracts.mjs";
import { git, included, withSource } from "./staging-source.mjs";
import { parse, pins, push, stage } from "./staging.mjs";

const current = "a".repeat(40),
  good = "b".repeat(40);
const publish = ["publish", "--candidate", current];
const recover = ["recover", "--restore", good, "--candidate", current];
const apply = ["--apply", target];
const shell = {
  HOME: "/synthetic",
  CONVEX_DEPLOYMENT: "prod:unused",
  CONVEX_DEPLOY_KEY: "never-forward",
  NODE_OPTIONS: "ignored",
};
function fixtures() {
  const log = [];
  const ops = {
    pins: () => log.push("pins"),
    withSource: (revision, fn) => {
      log.push("source");
      return fn("/scratch", { revision, backendSha256: "digest" });
    },
    typecheck: () => log.push("tsc"),
    verify: () => {
      log.push("metadata");
      return endpoint;
    },
    tip: () => {
      log.push("origin");
      return current + "\trefs/heads/staging";
    },
    compatibility: () => ({
      documents: [],
      indexes: [],
      schemaValidationChanged: false,
    }),
    differences: () => ({ schemaChanged: true, cronFileChanged: false }),
    apply: () => log.push("write"),
  };
  return { ops, log };
}

test("both operations default to offline validation, before any external checks", () => {
  for (const args of [publish, recover]) {
    const { log, ops } = fixtures();
    const report = stage(args, {}, ops);
    assert.deepEqual(log, ["pins", "source", "tsc"]);
    assert.equal(report.revision, args === recover ? good : current);
    assert.equal(report.status, "offline plan only");
    if (args === recover) {
      assert.equal(report.versusStagingTip.schemaChanged, true);
      assert.match(report.dataCompatibility, /review/);
    }
  }
});

test("an exact target and fresh staging tip authorize one isolated invocation", () => {
  for (const args of [publish, recover]) {
    const { log, ops } = fixtures();
    const result = stage([...args, ...apply], shell, ops);
    assert.deepEqual(log, [
      "pins",
      "source",
      "tsc",
      "metadata",
      "origin",
      "write",
    ]);
    assert.equal(result.target, "dev:" + target);
    assert.doesNotMatch(
      JSON.stringify(result),
      /synthetic|never-forward|unused/,
    );
  }
});

test("malformed, duplicated, targeting, execution and production flags are rejected", () => {
  for (const args of [
    [],
    ["deploy"],
    ["publish"],
    ["publish", "--candidate", "HEAD"],
    ["publish", "--candidate", "abcdef"],
    ["recover", "--candidate", current],
    ["recover", "--candidate", current, "--restore", current],
    [...publish, "--restore", good],
    [...publish, "--candidate", good],
    [...publish, "--apply"],
    [...publish, ...apply, ...apply],
    ...["prod", "production", "dev:" + target, endpoint, "other-dev-123"].map(
      (t) => [...publish, "--apply", t],
    ),
    ...[
      "--prod",
      "--url",
      "--env-file",
      "--run",
      "--admin-key",
      "--deployment",
      "--typecheck",
      "--cmd",
    ].map((f) => [...publish, f, "x"]),
  ]) {
    assert.throws(() => parse(args, shell));
  }
  assert.throws(() => parse([...publish, ...apply], {}));
});

test("fixture flags and fake models stop even a syntactically valid request", () => {
  for (const key of [
    "MODEL_FAKE",
    "EVAL_FAKES",
    "MAYA_QA_ONLY",
    "MAYA_NATIVE_RUN",
    "SCRAPE_FIXTURES",
    "CLAW_FAKE",
    "FRAMES_FAKE_FAIL",
    "MODEL_PROVIDER",
    "LLM_PROVIDER",
  ]) {
    const { log, ops } = fixtures();
    assert.throws(
      () => stage([...publish, ...apply], { ...shell, [key]: "stub" }, ops),
      /fake model/,
    );
    assert.deepEqual(log, []);
  }
});

test("local staging must match exactly and rollback must belong to that history", () => {
  assert.throws(() => pins(parse(publish, {}), () => good), /origin\/staging/);
  const plan = parse(recover, {});
  assert.throws(
    () =>
      pins(plan, (argv) => {
        if (argv[0] === "merge-base") throw Error();
        return current;
      }),
    /history/,
  );
  const calls = [];
  pins(plan, (argv) => {
    calls.push(argv);
    return current;
  });
  assert.deepEqual(calls, [
    ["rev-parse", "--verify", "refs/remotes/origin/staging^{commit}"],
    ["merge-base", "--is-ancestor", good, current],
  ]);
});

test("selection error, stale remote, wrong branch, type failure or access failure never pushes", () => {
  for (const patch of [
    { verify: () => endpoint + ".invalid" },
    { tip: () => good + "\trefs/heads/staging" },
    { tip: () => current + "\trefs/heads/main" },
    { withSource: (_, fn) => fn("/scratch", { revision: good }) },
    {
      typecheck: () => {
        throw Error("sensitive");
      },
    },
    {
      verify: () => {
        throw Error("sensitive");
      },
    },
  ]) {
    const { ops, log } = fixtures();
    assert.throws(
      () => stage([...publish, ...apply], shell, { ...ops, ...patch }),
      (error) => !error.message.includes("sensitive"),
    );
    assert.ok(!log.includes("write"));
  }
});

test("unknown acceptance has no automatic retry or disclosure of child output", () => {
  const { ops, log } = fixtures();
  ops.apply = () => {
    log.push("write");
    throw Error("sensitive");
  };
  assert.throws(
    () => stage([...recover, ...apply], shell, ops),
    (error) =>
      error.message.includes("Check deployment history") &&
      !error.message.includes("sensitive"),
  );
  assert.equal(log.filter((item) => item === "write").length, 1);
});

test("the pinned CLI selects the exact deployment from an explicit dev selector", () => {
  const source = readFileSync(
    join(root, "node_modules/convex/src/cli/lib/deploymentSelection.ts"),
    "utf8",
  );
  assert.match(source, /cliArgs\.envFile !== undefined/);
  assert.match(
    source,
    /selectionWithinProject\.kind === "unspecified"[\s\S]*kind: "deploymentName" as const,\s*deploymentName: targetDeploymentName/,
  );
  const dev = readFileSync(
    join(root, "node_modules/convex/src/cli/dev.ts"),
    "utf8",
  );
  assert.match(dev, /getDeploymentSelection\(ctx, cmdOptions\)/);
  assert.doesNotMatch(dev, /implicitProd:\s*true/);
});

test("the selected CLI command uses only a temporary dev selector and sanitized environment", () => {
  const repo = git(["rev-parse", "--verify", "HEAD"]).toString().trim();
  let path;
  const result = withSource(repo, (dir, info) => {
    path = dir;
    assert.deepEqual(readdirSync(dir).sort(), [
      "convex",
      "lib",
      "node_modules",
      "package.json",
    ]);
    assert.equal(statSync(dir).mode & 0o077, 0);
    assert.equal(lstatSync(join(dir, "node_modules")).isSymbolicLink(), true);
    assert.ok(
      !JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).scripts,
    );
    assert.ok(info.excluded.testFiles > 0);
    assert.ok(info.files > 0);
    assert.match(info.backendSha256, /^[a-f0-9]{64}$/);
    let calls = 0;
    push(dir, shell.HOME, (exe, args, options) => {
      calls++;
      assert.equal(exe, process.execPath);
      assert.equal(options.cwd, dir);
      assert.deepEqual(Object.keys(options.env).sort(), [
        "CI",
        "CONVEX_DEPLOYMENT",
        "DO_NOT_TRACK",
        "HOME",
        "NO_COLOR",
        "PATH",
      ]);
      assert.equal(options.env.CONVEX_DEPLOYMENT, "dev:" + target);
      assert.deepEqual(options.stdio, ["ignore", "pipe", "pipe"]);
      const selection = join(dir, "staging.selector");
      assert.equal(
        readFileSync(selection, "utf8"),
        "CONVEX_DEPLOYMENT=dev:" + target + "\n",
      );
      assert.deepEqual(args, [
        join(root, "node_modules/convex/bin/main.js"),
        "dev",
        "--once",
        "--env-file",
        selection,
        "--codegen",
        "disable",
        "--typecheck",
        "enable",
        "--tail-logs",
        "disable",
      ]);
    });
    assert.equal(calls, 1);
    return info;
  });
  assert.equal(existsSync(path), false);
  assert.deepEqual(
    withSource(repo, (_, info) => info),
    result,
  );
  assert.throws(
    () =>
      withSource(repo, (dir) => {
        path = dir;
        throw Error("stopped");
      }),
    /stopped/,
  );
  assert.equal(existsSync(path), false);
});

test("reject path traversal and exclude unrelated web, test and secret files", () => {
  for (const path of [
    ".env.local",
    "app/page.tsx",
    "scripts/convex-deploy.sh",
    "lib/secrets.ts",
    "convex/a/__tests__/foo.ts",
    "convex/a/fixtures.live.json",
    "convex/thing.test.ts",
  ])
    assert.equal(included(path), false);
  for (const path of [
    "convex/../file.ts",
    "convex/private/.env",
    "convex/node_modules/foo.ts",
    "convex/extra.mjs",
  ])
    assert.throws(() => included(path));
  assert.equal(included("convex/_generated/api.js"), true);
});

test("shell aliases cannot fall through to the production wrapper or a detached checkout", () => {
  const read = (name) => {
    const path = join(root, "scripts", name + ".sh");
    execFileSync("/bin/bash", ["-n", path], { env: {} });
    return readFileSync(path, "utf8");
  };
  const legacy = read("convex-deploy");
  const branch = legacy.slice(
    legacy.indexOf("  staging)"),
    legacy.indexOf("  production)"),
  );
  assert.match(branch, /exec bash .*convex-staging\.sh/);
  assert.doesNotMatch(branch, /DEPLOY_KEY|npx|prod/);
  assert.match(legacy, /production\).*CONVEX_DEPLOY_KEY_PRODUCTION/);
  const publishScript = read("convex-staging"),
    recoverScript = read("rollback");
  assert.match(publishScript, /staging\.mjs" publish/);
  assert.match(recoverScript, /staging\.mjs" recover --restore/);
  assert.doesNotMatch(
    publishScript + recoverScript,
    /\.env\.local|worktree|git checkout|npx|npm ci|deploy_key/i,
  );
  const guard = read("convex-deploy-guard");
  assert.ok(
    guard.indexOf("MODEL_FAKE") > 0 &&
      guard.indexOf("MODEL_FAKE") < guard.indexOf("exec npx"),
  );
});

test("recovery that can strand current data never reaches the network", () => {
  const { ops, log } = fixtures();
  ops.compatibility = () => ({
    documents: ["creators.beta"],
    indexes: [],
    schemaValidationChanged: false,
  });
  const report = stage(recover, shell, ops);
  assert.deepEqual(report.incompatibleDocuments, ["creators.beta"]);
  assert.throws(
    () => stage([...recover, ...apply], shell, ops),
    /expanded schema/,
  );
  assert.deepEqual(log, ["pins", "source", "tsc", "pins", "source", "tsc"]);
});
