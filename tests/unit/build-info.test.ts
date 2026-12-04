import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { computeBuildId, currentBuildStatus, describeEntryPoint, STARTUP_BUILD } from "../../src/build-info.js";
import { makeTempDir } from "../helpers/temp-repo.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function codeTree(files: Record<string, string>): string {
  const root = makeTempDir("lmcp-build-");
  dirs.push(root);
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(join(root, rel, ".."), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  return root;
}

describe("runtime build identification", () => {
  it("is deterministic for identical code and changes when any code file changes", () => {
    const a = codeTree({ "index.js": "a", "tools/x.js": "x" });
    const b = codeTree({ "tools/x.js": "x", "index.js": "a" });
    expect(computeBuildId(a)).toMatch(/^[0-9a-f]{12}$/);
    expect(computeBuildId(a)).toBe(computeBuildId(b));
    writeFileSync(join(b, "tools/x.js"), "x2");
    expect(computeBuildId(b)).not.toBe(computeBuildId(a));
  });

  it("ignores source maps and declarations, and reports unknown for an unreadable root", () => {
    const a = codeTree({ "index.js": "a" });
    const id = computeBuildId(a);
    writeFileSync(join(a, "index.js.map"), "{}");
    writeFileSync(join(a, "types.d.ts"), "export {}");
    expect(computeBuildId(a)).toBe(id);
    expect(computeBuildId("/nonexistent/lmcp-build")).toBe("unknown");
  });

  it("detects a stale process when the code on disk differs from the code loaded at startup", () => {
    const root = codeTree({ "index.js": "v1" });
    const startup = { buildId: computeBuildId(root) };
    expect(currentBuildStatus(root, startup).staleProcess).toBe(false);
    writeFileSync(join(root, "index.js"), "v2");
    const status = currentBuildStatus(root, startup);
    expect(status.staleProcess).toBe(true);
    expect(status.onDiskBuildId).not.toBe(status.buildId);
  });

  it("discloses the entry point only relative to the installation directory", () => {
    expect(describeEntryPoint("/opt/app/dist/index.js", "/opt/app")).toBe("dist/index.js");
    expect(describeEntryPoint("/home/someone/elsewhere.js", "/opt/app")).toBe("<outside installation directory>");
    expect(describeEntryPoint(undefined, "/opt/app")).toBe("unknown");
  });

  it("identifies the code loaded by this test process", () => {
    expect(STARTUP_BUILD.mode).toBe("source");
    expect(STARTUP_BUILD.buildId).toMatch(/^[0-9a-f]{12}$/);
  });
});
