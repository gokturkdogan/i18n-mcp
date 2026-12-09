import { compareVersions, GitExecutionError, GitUnavailableError, MINIMUM_GIT_VERSION, type GitRunner } from "../git/git-runner.js";

/**
 * Runtime prerequisite diagnostics (PHASE 11 §6). Read-only: reports the running Node.js version against the declared
 * engine minimum and the Git found by the hardened runner against the minimum VERIFIED version (OD-032). It never
 * weakens a check to accept an older installation: an unsupported or missing Git keeps every Git-based tool failing
 * closed (`GIT_UNSUPPORTED` / `GIT_UNAVAILABLE`), and this report only explains why.
 */

/** Declared engine minimum (package.json `engines.node`); a unit test keeps both in sync. */
export const MINIMUM_NODE_VERSION = "22.12.0";

export interface NodePrerequisite {
  version: string;
  minimum: string;
  status: "SUPPORTED" | "UNSUPPORTED";
}

export interface GitPrerequisite {
  version: string | null;
  minimum: string;
  status: "SUPPORTED" | "UNSUPPORTED" | "UNAVAILABLE";
  detail: string;
}

export function nodePrerequisite(version: string = process.versions.node): NodePrerequisite {
  return { version, minimum: MINIMUM_NODE_VERSION, status: compareVersions(version, MINIMUM_NODE_VERSION) >= 0 ? "SUPPORTED" : "UNSUPPORTED" };
}

/** Runs only `git version` (allowlisted, with the runner's one-time hardening/version probe). */
export async function gitPrerequisite(git: GitRunner, cwd: string): Promise<GitPrerequisite> {
  try {
    const r = await git(["version"], cwd);
    const version = /git version (\d+\.\d+\.\d+)/.exec(r.stdout)?.[1] ?? null;
    return { version, minimum: MINIMUM_GIT_VERSION, status: "SUPPORTED", detail: "the hardened Git runner accepted this Git (version and every safety option)" };
  } catch (error) {
    if (error instanceof GitExecutionError && error.kind === "unsupported") return { version: null, minimum: MINIMUM_GIT_VERSION, status: "UNSUPPORTED", detail: error.message };
    if (error instanceof GitUnavailableError) return { version: null, minimum: MINIMUM_GIT_VERSION, status: "UNAVAILABLE", detail: "Git was not found or could not be started (check PATH of the process started by Cursor)" };
    return { version: null, minimum: MINIMUM_GIT_VERSION, status: "UNAVAILABLE", detail: error instanceof Error ? error.message : String(error) };
  }
}
