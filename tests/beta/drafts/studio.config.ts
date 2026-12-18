import { defineConfig } from "vitest/config";

// The regular CI suite does not need ffmpeg and can never invoke paid mode.
export default defineConfig({
  envDir: false,
  test: {
    environment: "node",
    server: { deps: { inline: ["convex-test"] } },
    include: ["tests/beta/drafts/studio.run.ts"],
    fileParallelism: false, maxConcurrency: 1, minWorkers: 1, maxWorkers: 1,
    testTimeout: 200_000,
  },
});
