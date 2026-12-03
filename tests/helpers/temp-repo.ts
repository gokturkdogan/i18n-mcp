import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Synthetic Git repositories for tests. Created only under the OS temp
 * directory; never a company repository. Test helpers (not the server) may
 * run mutating Git commands here to build fixtures.
 */

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
};

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8" });
}

export function makeTempDir(prefix = "lmcp-test-"): string {
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)));
}

export interface TempRepo {
  root: string;
  cleanup: () => void;
}

/** Creates a repository with one commit and one uncommitted change, at `<tmp>/<name>`. */
export function createTempRepo(name = "repo", options: { commit?: boolean } = {}): TempRepo {
  const parent = makeTempDir();
  const root = join(parent, name);
  mkdirSync(root, { recursive: true });
  git(root, "init", "-q", "-b", "main");
  mkdirSync(join(root, "src", "components"), { recursive: true });
  writeFileSync(join(root, "src", "components", "Button.tsx"), "export const B = () => <button>Keşfet</button>;\n");
  if (options.commit !== false) {
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "initial");
    writeFileSync(join(root, "src", "components", "Button.tsx"), "export const B = () => <><button>Keşfet</button><button>Keşfet</button></>;\n");
  }
  return { root: realpathSync(root), cleanup: () => rmSync(parent, { recursive: true, force: true }) };
}

/** Byte-level snapshot of the working tree files and the Git index, to prove nothing changed. */
export function snapshotRepo(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  // Read the index BEFORE running any git command, and run the helper's own
  // git commands with --no-optional-locks: a plain `git status` refreshes and
  // rewrites .git/index, which would make this snapshot change itself.
  const indexPath = join(root, ".git", "index");
  try {
    out[".git/index"] = readFileSync(indexPath).toString("base64");
    out[".git/index#mtime"] = String(statSync(indexPath).mtimeMs);
  } catch {
    out[".git/index"] = "absent";
  }
  const files = git(root, "--no-optional-locks", "ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0").filter(Boolean);
  for (const f of files) out[f] = readFileSync(join(root, f)).toString("base64");
  out["#status"] = git(root, "--no-optional-locks", "status", "--porcelain=v2", "--branch");
  return out;
}
