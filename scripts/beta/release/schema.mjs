// Compare two pinned backend contracts without accessing a deployment or
// taking a copy of customer data. Unknown changes require manual review.
import { isDeepStrictEqual as equal, parseArgs } from "node:util";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import { root } from "./contracts.mjs";
import { sha, withSource } from "./staging-source.mjs";

export function registration(revision) {
  if (!sha(revision)) throw Error("Use a full revision");
  const { buildSync } = createRequire(
    root + "node_modules/convex/package.json",
  )("esbuild");
  return withSource(revision, (dir, manifest) => {
    const bundle = buildSync({
      entryPoints: [dir + "/convex/schema.ts"],
      platform: "node",
      format: "cjs",
      bundle: true,
      write: false,
      logLevel: "silent",
    });
    const registrationModule = { exports: {} };
    runInNewContext(
      bundle.outputFiles[0].text,
      {
        module: registrationModule,
        URL,
        TextDecoder,
        TextEncoder,
        process: { env: {} },
      },
      { timeout: 3000 },
    );
    return {
      ...JSON.parse(registrationModule.exports.default.export()),
      revision,
      backendSha256: manifest.backendSha256,
    };
  });
}

// Can an existing document encoded by 'old' still pass the new validator?
export function differences(old, next, path) {
  if (equal(old, next) || next?.type === "any") return [];
  if (!old || !next) return [path];
  if (old.type === "union")
    return old.value.flatMap((t) => differences(t, next, path));
  if (next.type === "union")
    return next.value.some((t) => differences(old, t, path).length === 0)
      ? []
      : [path];
  if (old.type !== next.type) return [path];
  if (old.type === "array")
    return differences(old.value, next.value, path + "[]");
  if (old.type !== "object") return [path];
  const issues = [];
  for (const key of new Set([
    ...Object.keys(old.value),
    ...Object.keys(next.value),
  ])) {
    const from = old.value[key],
      to = next.value[key],
      field = path + "." + key;
    if (!from && to.optional) continue;
    if (!from || !to || (from.optional && !to.optional)) issues.push(field);
    else issues.push(...differences(from.fieldType, to.fieldType, field));
  }
  return issues;
}

export function inspect(before, after) {
  const documents = [],
    indexes = [];
  for (const prior of before.tables) {
    const name = prior.tableName;
    const next = after.tables.find((t) => t.tableName === name);
    if (!next) {
      documents.push(name);
      continue;
    }
    documents.push(...differences(prior.documentType, next.documentType, name));
    for (const type of ["indexes", "searchIndexes", "vectorIndexes"]) {
      for (const index of prior[type] ?? []) {
        if (!(next[type] ?? []).some((n) => equal(n, index)))
          indexes.push(name + "." + index.indexDescriptor);
      }
    }
  }
  return {
    documents: [...new Set(documents)].sort(),
    indexes,
    schemaValidationChanged: before.schemaValidation !== after.schemaValidation,
    extraTables: after.tables
      .filter((t) => !before.tables.some((p) => p.tableName === t.tableName))
      .map((t) => t.tableName),
  };
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const { values } = parseArgs({
    options: { candidate: { type: "string" }, base: { type: "string" } },
  });
  try {
    const before = registration(values.base),
      after = registration(values.candidate);
    const forward = inspect(before, after),
      backward = inspect(after, before);
    console.log(
      JSON.stringify(
        {
          forward,
          backward,
          baseSha256: before.backendSha256,
          candidateSha256: after.backendSha256,
        },
        null,
        2,
      ),
    );
    if (
      forward.documents.length ||
      forward.indexes.length ||
      forward.schemaValidationChanged
    )
      process.exitCode = 1;
  } catch {
    console.error(
      "Use --base and --candidate with two full, reviewed local commit hashes and installed dependencies.",
    );
    process.exitCode = 2;
  }
}
