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
    // machine (multi-step tests timed out only in the full parallel run, not alone). Measured on an awake 14-core Mac:
    // 4 workers took about the same wall time as 6 but used about 30% less of each test's time budget; 3 were slower.
    // A bounded worker count changes scheduling only, no assertion.
    maxWorkers: 4,
    hookTimeout: 60_000,
  },
});
