/**
 * Excluded from ordinary Vitest discovery, offline modes and dry runs. Requires
 * both a reviewed subset via the CLI and an explicitly supplied disposable test key.
 */
import { it } from "vitest";
import { run } from "./runner";

it("compares reviewed fictional stories via pinned text models", async () => {
  const token = process.env.MAYA_QA_ONE_RUN_TOKEN;
  delete process.env.MAYA_QA_ONE_RUN_TOKEN;
  if (!token || process.env.MAYA_QA_PAID !== "approved-for-fictional-threads" || process.env.MAYA_QA_MODE !== "paid")
    throw Error("no explicit paid comparison authorization");
  // Hold this capability only in the model allowance. newWorld blocks every app transport.
  await run("paid", { key: token, send: globalThis.fetch.bind(globalThis) });
}, 510_000);
