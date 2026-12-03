import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

/** Builds dist/ once before the test run so the compiled stdio server can be exercised. */
export default function setup(): void {
  const root = resolve(import.meta.dirname, "../..");
  const require = createRequire(import.meta.url);
  const tsc = require.resolve("typescript/bin/tsc");
  rmSync(resolve(root, "dist"), { recursive: true, force: true });
  execFileSync(process.execPath, [tsc, "-p", "tsconfig.build.json"], { cwd: root, stdio: "inherit" });
}
