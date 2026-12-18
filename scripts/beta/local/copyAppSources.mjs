import { cpSync, lstatSync, mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";

/** Only pure, explicitly reviewed web helpers used by Convex. Never copy site configuration or env files. */
export function copyAppSources(root, dir) {
  const lib = join(dir, "lib");
  mkdirSync(lib, { recursive: true });
  if (realpathSync(lib) !== lib) throw Error("Expected a local lib directory");
  for (const file of ["appLink.ts", "siteEvents.ts", "siteProof.ts"]) {
    const source = join(root, "lib", file);
    const target = join(lib, file);
    if (!lstatSync(source).isFile() || lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink())
      throw Error("Expected ordinary website source files");
    cpSync(source, target);
  }
}
