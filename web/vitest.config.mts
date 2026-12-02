import path from "path";
import { defineConfig } from "vitest/config";

const alias = {
  "@": path.resolve(import.meta.dirname),
  "server-only": path.resolve(import.meta.dirname, "tests/stubs/server-only.ts"),
};

const isolatedNodeTests = [
  "api-jobs-create",
  "api-profiles-schedule",
  "api-scrape-config",
  "api-scrape-run",
  "backfill",
  "config",
  "instrumentation",
  "normalize-job",
  "scheduler",
  "scrape-cancel",
  "scrape-runner",
].map((name) => `tests/${name}.test.ts`);

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: "node-isolated",
          environment: "node",
          isolate: true,
          include: isolatedNodeTests,
        },
      },
      {
        resolve: { alias },
        test: {
          name: "node-shared",
          environment: "node",
          pool: "vmThreads",
          include: ["tests/**/*.test.ts"],
          exclude: isolatedNodeTests,
        },
      },
      {
        resolve: { alias },
        test: {
          name: "dom",
          pool: "vmThreads",
          environment: "happy-dom",
          environmentOptions: { happyDOM: { settings: { handleDisabledFileLoadingAsSuccess: true } } },
          include: ["tests/**/*.test.tsx"],
          setupFiles: ["./vitest.setup.ts"],
          globals: true,
        },
      },
    ],
  },
});
