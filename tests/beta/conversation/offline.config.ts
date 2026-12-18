import { defineConfig } from "vitest/config";

export default defineConfig({
  envDir: false,
  test: {
    environment: "node",
    server: { deps: { inline: ["convex-test"] } },
    include: ["tests/beta/conversation/offline.run.ts"],
    fileParallelism: false,
    maxConcurrency: 1,
    minWorkers: 1,
    maxWorkers: 1,
  },
});
