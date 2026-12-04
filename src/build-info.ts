import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Deterministic runtime build identification (PHASE 01.1 runtime mismatch fix).
 *
 * buildId = first 12 hex chars of SHA-256 over the running code tree
 * (relative path + content of every .js/.ts file, sorted; source maps and
 * declarations excluded). Identical build output ⇒ identical ID; any code
 * change ⇒ new ID. No build step, timestamp or external service is involved.
 *
 * The ID is computed once at process start (the code actually loaded into
 * memory) and recomputed on demand from disk, so a long-running process can
 * report that a newer build exists on disk ("stale process").
 */

/** dist/ when running compiled, src/ when running from source (tests). */
export const CODE_ROOT = dirname(fileURLToPath(import.meta.url));
export const INSTALL_DIR = resolve(CODE_ROOT, "..");

function listCodeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return listCodeFiles(full);
    return /\.(js|ts)$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [full] : [];
  });
}

export function computeBuildId(root: string = CODE_ROOT): string {
  try {
    const hash = createHash("sha256");
    for (const file of listCodeFiles(root).sort()) {
      hash.update(relative(root, file).split(sep).join("/"));
      hash.update("\0");
      hash.update(readFileSync(file));
      hash.update("\0");
    }
    return hash.digest("hex").slice(0, 12);
  } catch {
    return "unknown";
  }
}

const STARTED_AT = new Date(Date.now() - Math.round(process.uptime() * 1000)).toISOString();

/** Snapshot of the code loaded by THIS process, taken when the module is first imported. */
export const STARTUP_BUILD = Object.freeze({
  buildId: computeBuildId(),
  mode: basename(CODE_ROOT) === "dist" ? ("compiled" as const) : ("source" as const),
  startedAt: STARTED_AT,
  pid: process.pid,
});

/** Entry point relative to the installation directory; absolute paths outside it are not disclosed. */
export function describeEntryPoint(argv1: string | undefined, installDir: string = INSTALL_DIR): string {
  if (!argv1) return "unknown";
  const rel = relative(installDir, resolve(argv1));
  return rel.startsWith("..") || isAbsolute(rel) ? "<outside installation directory>" : rel.split(sep).join("/");
}

export interface BuildStatus {
  buildId: string;
  onDiskBuildId: string;
  staleProcess: boolean;
  mode: "compiled" | "source";
  startedAt: string;
  pid: number;
  entryPoint: string;
  installDirName: string;
}

export function currentBuildStatus(root: string = CODE_ROOT, startup: { buildId: string } = STARTUP_BUILD): BuildStatus {
  const onDisk = computeBuildId(root);
  return {
    buildId: startup.buildId,
    onDiskBuildId: onDisk,
    staleProcess: startup.buildId !== "unknown" && onDisk !== "unknown" && onDisk !== startup.buildId,
    mode: STARTUP_BUILD.mode,
    startedAt: STARTUP_BUILD.startedAt,
    pid: STARTUP_BUILD.pid,
    entryPoint: describeEntryPoint(process.argv[1]),
    installDirName: basename(INSTALL_DIR),
  };
}
