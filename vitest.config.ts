import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // Builds dist/ once so the compiled stdio server can be tested.
    globalSetup: ["tests/setup/global-build.ts"],
    // Blocks any non-loopback network access from test processes (AC-025).
    setupFiles: ["tests/setup/network-guard.ts"],
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
