import { runInNewContext } from "node:vm";
import { createRequire } from "node:module";
import { endpoint, root, scope, summarize } from "./contracts.mjs";

// Reuse the builder provided by Convex. Load function registrations only.
// No .env loading, dev process, handler execution or generated files.
export function localMetadata() {
  const { buildSync } = createRequire(root + "node_modules/convex/package.json")("esbuild");
  const contents = Object.keys(scope)
    .map((id, i) => {
      const [file, method] = id.split(":");
      return "export {" + method + " as f" + i + '} from "./convex/' + file + '";';
    })
    .join("\n");
  const result = buildSync({
    stdin: { contents, resolveDir: root },
    target: "node22",
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    logLevel: "silent",
  });
  const bundle = { exports: {} };
  runInNewContext(
    result.outputFiles[0].text,
    { module: bundle, URL, TextDecoder, TextEncoder, process: { env: {} } },
    { timeout: 5000 },
  );
  const functions = Object.entries(scope).map(([identifier, expected], i) => {
    const f = bundle.exports["f" + i];
    const functionType = f.isQuery ? "Query" : f.isMutation ? "Mutation" : f.isAction ? "Action" : null;
    const kind = f.isInternal ? "internal" : f.isPublic ? "public" : null;
    if (expected !== kind + " " + functionType) throw Error("Unexpected local access");
    return {
      identifier,
      functionType,
      visibility: { kind },
      args: JSON.parse(f.exportArgs()),
      returns: JSON.parse(f.exportReturns()),
    };
  });
  return { ...summarize({ url: endpoint, functions }), source: "local" };
}
