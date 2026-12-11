import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // Builds dist/ once so the compiled stdio server can be tested.
    globalSetup: ["tests/setup/global-build.ts"],
    // Blocks any non-loopback network access from test processes (AC-025).
    setupFiles: ["tests/setup/network-guard.ts"],
    testTimeout: 20_000,
    // The integration suites spawn many hardened Git subprocesses each; one test file per core oversubscribed the
    // machine (multi-step tests timed out only in the full parallel run, not alone). A bounded worker count changes
    // scheduling only, no assertion.
    maxWorkers: 6,
    hookTimeout: 60_000,
  },
});
