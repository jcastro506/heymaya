import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  compare,
  endpoint,
  root,
  scope,
  summarize,
  target,
} from "./contracts.mjs";
import { localMetadata } from "./local.mjs";
import { capture } from "./read-staging.mjs";
import { configuration, pinFailures, rollback } from "./preflight.mjs";

const name = "onboarding/beta:redeem";
const row = {
  identifier: "onboarding/beta.js:redeem",
  visibility: { kind: "public" },
  functionType: "Mutation",
  args: {
    type: "object",
    value: {
      code: { fieldType: { type: "string" }, optional: false },
      adult: { fieldType: { type: "boolean" }, optional: false },
      aiConsent: { fieldType: { type: "boolean" }, optional: true },
    },
  },
  returns: {
    type: "object",
    value: {
      ok: { fieldType: { type: "boolean" }, optional: false },
      error: { fieldType: { type: "string" }, optional: true },
    },
  },
};
const spec = (...functions) => ({ url: endpoint, functions });
const now = 1000000;
const local = localMetadata();

test("the installed CLI reader uses only API metadata and cloud URL queries", () => {
  const source = readFileSync(
    root + "node_modules/convex/src/cli/lib/functionSpec.ts",
    "utf8",
  );
  assert.deepEqual(
    [...source.matchAll(/functionName: "([^"]+)"/g)].map((m) => m[1]),
    ["_system/cli/modules:apiSpec", "_system/cli/convexUrl:cloudUrl"],
  );
  assert.equal(source.match(/await runSystemQuery\(/g)?.length, 2);
  assert.doesNotMatch(source, /runMutation|runAction/);
});

test("actual registrations include every intended control at the expected visibility", () => {
  assert.equal(Object.keys(scope).length, 28);
  assert.deepEqual(Object.keys(local.signatures), Object.keys(scope));
  assert.deepEqual(
    local.signatures[name],
    summarize(spec(row)).signatures[name],
  );
  assert.equal(
    local.signatures["onboarding/beta:issue"].access,
    "internal Action",
  );
  assert.equal(local.signatures["ui:today"].returns, null);
  assert.equal(
    local.signatures["core/imessage:markOptedOut"].access,
    "internal Mutation",
  );
  assert.throws(() => compare(local, local));
  assert.deepEqual(compare(local, { ...local, source: "function-spec" }), {});
});

test("CLI invocation is opt-in, named, read-only and ignores deployment variables", () => {
  let calls = 0;
  const runner = (exe, args, options) => {
    calls++;
    assert.equal(exe, process.execPath);
    assert.match(args[0], /node_modules\/convex\/bin\/main\.js$/);
    assert.deepEqual(args.slice(1), [
      "function-spec",
      "--deployment",
      target,
      "--env-file",
      "/dev/null",
    ]);
    assert.deepEqual(Object.keys(options.env).sort(), [
      "CI",
      "DO_NOT_TRACK",
      "HOME",
      "NO_COLOR",
    ]);
    assert.deepEqual(options.stdio, ["ignore", "pipe", "pipe"]);
    return JSON.stringify(spec(row));
  };
  for (const flags of [
    [],
    ["--prod"],
    ["--metadata-only", "--prod"],
    ["--metadata-only", "--file"],
  ]) {
    assert.throws(() => capture(flags, runner, "/synthetic"));
  }
  assert.equal(calls, 0);
  assert.deepEqual(
    capture(["--metadata-only"], runner, "/synthetic").signatures[name],
    local.signatures[name],
  );
  assert.equal(calls, 1);
});

test("only approved names and hashed validators survive the export", () => {
  const input = spec(
    {
      ...row,
      description: "private",
      args: { type: "literal", value: "sensitive" },
    },
    { ...row, identifier: "internal.js:sensitive" },
    { functionType: "HttpAction", path: "/sensitive" },
  );
  const filtered = summarize(input, now);
  assert.deepEqual(Object.keys(filtered.signatures), [name]);
  assert.doesNotMatch(
    JSON.stringify(filtered),
    /private|sensitive|literal|description|code|adult/,
  );
  assert.match(filtered.signatures[name].args, /^[0-9a-f]{64}$/);
});

test("missing, duplicate, malformed and wrong-target metadata fail closed", () => {
  for (const input of [
    spec(),
    spec(row, row),
    spec(row, { ...row, identifier: name }),
    spec({ ...row, args: null }),
    spec({ ...row, visibility: null }),
    { ...spec(row), url: endpoint + ".invalid" },
  ])
    assert.throws(() => summarize(input));
  const baseline = summarize(spec(row), now);
  for (const changed of [
    { url: endpoint + "/" },
    { at: now + 1 },
    { at: now - 900001 },
    { format: 2 },
    { signatures: { other: {} } },
  ]) {
    assert.throws(() => compare(baseline, { ...baseline, ...changed }, now));
  }
});

test("visibility, kind, arguments, return validator and absence are separate failures", () => {
  const baseline = summarize(spec(row), now);
  const diff = (patch) =>
    compare(baseline, summarize(spec({ ...row, ...patch }), now), now);
  assert.deepEqual(diff({ visibility: { kind: "internal" } }), {
    [name]: ["access"],
  });
  assert.deepEqual(diff({ functionType: "Action" }), { [name]: ["access"] });
  assert.deepEqual(diff({ args: { type: "object", value: {} } }), {
    [name]: ["args"],
  });
  assert.deepEqual(diff({ returns: null }), { [name]: ["returns"] });
  assert.deepEqual(compare(baseline, { ...baseline, signatures: {} }, now), {
    [name]: ["missing"],
  });
  assert.deepEqual(
    diff({
      args: {
        value: {
          aiConsent: row.args.value.aiConsent,
          adult: row.args.value.adult,
          code: row.args.value.code,
        },
        type: "object",
      },
    }),
    {},
  );
});

const candidate = "a".repeat(40),
  base = "b".repeat(40);
test("candidate pin, staging base, known branch, tracking, ancestry and clean status all matter", () => {
  const state = {
    head: candidate,
    staging: base,
    branch: "codex/maya-creator-beta",
    matchesOrigin: true,
    containsStaging: true,
    clean: true,
  };
  const pins = { candidate, base };
  assert.deepEqual(pinFailures(state, pins), []);
  assert.deepEqual(pinFailures(state, {}), [
    "pinnedCandidate",
    "pinnedStaging",
  ]);
  for (const change of [
    { head: base },
    { staging: candidate },
    { branch: "main" },
    { branch: "HEAD" },
    { clean: false },
    { matchesOrigin: false },
    { containsStaging: false },
  ]) {
    assert.equal(pinFailures({ ...state, ...change }, pins).length, 1);
  }
});

test("Release, Debug, the Xcode project and deployment map must agree", () => {
  assert.ok(Object.values(configuration()).every(Boolean));
  assert.equal(
    configuration({ release: "MAYA_CONVEX_URL = " + endpoint + ".invalid" })
      .releaseTargetsStaging,
    false,
  );
  assert.equal(
    configuration({ debug: "MAYA_CONVEX_URL = " + endpoint }).pinnedDebug,
    false,
  );
  assert.equal(configuration({ project: "" }).appScheme, false);
  assert.equal(configuration({ project: "" }).allThreeBundles, false);
  assert.equal(configuration({ vercel: "{}" }).separateWebBranches, false);
  assert.equal(
    configuration({ staging: "convex deploy" }).namedDevScript,
    false,
  );
  assert.equal(
    configuration({ runner: '["deploy", "--yes"]' }).namedDevScript,
    false,
  );
  assert.equal(
    configuration({ alias: "convex deploy --yes" }).namedDevScript,
    false,
  );
});

test("web and backend rollback anchors are independent and never imply successful recovery", () => {
  const exists = (sha, path) =>
    path.startsWith("convex/") ? sha === candidate : true;
  const web = rollback(base, undefined, exists);
  assert.equal(web.webSource, true);
  assert.equal(web.backendSource, false);
  assert.equal(rollback(base, base, exists).backendSource, false);
  const both = rollback(base, candidate, exists);
  assert.equal(both.backendSource, true);
  assert.equal(both.recovery, "unverified");
  assert.equal(both.deploymentHistory, "unverified");
});
