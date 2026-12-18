// Deliberately separate from vitest.config. Running these spends API credits.
// Only fixed public metadata and fictional creators. No cloud deployment or dispatch runner.
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    server: { deps: { inline: ["convex-test"] } },
    include: ["tests/beta/*.live.ts"],
    testTimeout: 220_000,
    maxConcurrency: 2,
  },
});
