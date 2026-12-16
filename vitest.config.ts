import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: ["packages/core/src/**/*.ts", "packages/sdk/src/**/*.ts", "apps/worker/src/**/*.ts"],
      exclude: ["apps/worker/src/index.ts", "apps/worker/src/providers.ts"],
    },
  },
});
