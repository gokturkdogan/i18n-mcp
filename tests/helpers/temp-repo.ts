import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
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
/**
 * `hardened`: the helper's own Git calls use the same protections as the server
 * (no attributes, no fsmonitor), for repositories with hostile configuration.
 */
export function snapshotRepo(root: string, options: { hardened?: boolean } = {}): Record<string, string> {
  const h = options.hardened ? ["--attr-source=4b825dc642cb6eb9a060e54bf8d69288fbee4904", "-c", "core.fsmonitor=false", "-c", "core.attributesFile=/dev/null", ...neutralizeFilters(root)] : [];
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
  const files = git(root, "--no-optional-locks", ...h, "ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0").filter(Boolean);
  for (const f of files) {
    const full = join(root, f);
    let st;
    try {
      st = lstatSync(full);
    } catch {
      out[f] = "<missing>";
      continue;
    }
    out[f] = st.isSymbolicLink() ? `<symlink:${readlinkSync(full)}>` : st.isDirectory() ? "<directory>" : readFileSync(full).toString("base64");
  }
  out["#status"] = git(root, "--no-optional-locks", ...h, "status", "--porcelain=v2", "--branch");
  // References, HEAD and repository configuration (PHASE 02 side-effect evidence).
  const gitDir = join(root, ".git");
  for (const rel of ["HEAD", "config", "packed-refs"]) {
    try {
      out[`.git/${rel}`] = readFileSync(join(gitDir, rel)).toString("base64");
    } catch {
      out[`.git/${rel}`] = "absent";
    }
  }
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full, `${prefix}${entry.name}/`);
      else out[`.git/refs/${prefix}${entry.name}`] = readFileSync(full).toString("base64");
    }
  };
  try {
    walk(join(gitDir, "refs"), "");
  } catch {
    // linked worktree or unusual layout: refs evidence omitted
  }
  return out;
}

/** Same neutralization the server applies: disable every configured filter driver (helper's own Git calls). */
function neutralizeFilters(root: string): string[] {
  let raw: string;
  try {
    raw = git(root, "config", "-z", "--get-regexp", "^filter\\.");
  } catch {
    return []; // exit 1: no filter drivers configured
  }
  const names = new Set<string>();
  for (const rec of raw.split("\0")) {
    const m = /^filter\.(.+)\.(clean|smudge|process|required)$/i.exec(rec.split("\n")[0] ?? "");
    if (m?.[1]) names.add(m[1]);
  }
  return [...names].flatMap((n) => ["-c", `filter.${n}.clean=`, "-c", `filter.${n}.smudge=`, "-c", `filter.${n}.process=`, "-c", `filter.${n}.required=false`]);
}

export interface FixtureRepo {
  root: string;
  write: (rel: string, content: string | Buffer) => void;
  remove: (rel: string) => void;
  git: (...args: string[]) => string;
  commit: (message?: string) => void;
  cleanup: () => void;
}

/** Empty repository with an optional initial commit of `files`, isolated from the developer's Git config. */
export function fixtureRepo(files: Record<string, string | Buffer> = {}, options: { name?: string; commit?: boolean } = {}): FixtureRepo {
  const parent = makeTempDir("lmcp-scope-");
  const root = join(parent, options.name ?? "repo");
  mkdirSync(root, { recursive: true });
  git(root, "init", "-q", "-b", "main");
  const repo: FixtureRepo = {
    root: realpathSync(root),
    write: (rel, content) => {
      mkdirSync(join(root, rel, ".."), { recursive: true });
      writeFileSync(join(root, rel), content);
    },
    remove: (rel) => rmSync(join(root, rel), { recursive: true, force: true }),
    git: (...args) => git(root, ...args),
    commit: (message = "commit") => {
      git(root, "add", "-A");
      git(root, "commit", "-q", "--allow-empty", "-m", message);
    },
    cleanup: () => rmSync(parent, { recursive: true, force: true }),
  };
  for (const [rel, content] of Object.entries(files)) repo.write(rel, content);
  if (options.commit !== false) repo.commit("initial");
  return repo;
}

/** Git runner for tests: production hardening, but HOME points to an empty directory (no developer config). */
export function isolatedGitHome(): string {
  return makeTempDir("lmcp-git-home-");
}
