import { execFile } from "node:child_process";

/**
 * Hardened, read-only Git runner (GIT_SCOPE_POLICY.md §3).
 *
 * - execFile with an argument array; never a shell (REQ-SEC-002).
 * - Only allowlisted read-only subcommands. PHASE 01 needs only `rev-parse`
 *   and `symbolic-ref`; PHASE 02 will extend the list deliberately.
 * - `--no-optional-locks` so Git never rewrites `.git/index` (INV-012).
 * - Sanitized environment: inherited GIT_* variables cannot redirect Git to
 *   another repository or index.
 */

const ALLOWED_SUBCOMMANDS = new Set(["rev-parse", "symbolic-ref"]);

const ENV_ALLOWLIST = ["PATH", "Path", "HOME", "USERPROFILE", "SystemRoot", "SYSTEMROOT", "TMPDIR", "TEMP", "TMP", "PATHEXT"];

export interface GitResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export class GitUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitUnavailableError";
  }
}

export type GitRunner = (args: readonly string[], cwd: string) => Promise<GitResult>;

export function buildGitEnv(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ENV_ALLOWLIST) {
    const value = source[key];
    if (value !== undefined) env[key] = value;
  }
  env.GIT_OPTIONAL_LOCKS = "0";
  env.GIT_TERMINAL_PROMPT = "0";
  env.GIT_PAGER = "cat";
  env.LC_ALL = "C";
  return env;
}

export function createGitRunner(options: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {}): GitRunner {
  const timeout = options.timeoutMs ?? 10_000;
  const env = buildGitEnv(options.env ?? process.env);
  return (args, cwd) => {
    const subcommand = args[0];
    if (subcommand === undefined || !ALLOWED_SUBCOMMANDS.has(subcommand)) {
      return Promise.reject(new Error(`Git subcommand not allowlisted: ${String(subcommand)}`));
    }
    const fullArgs = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.quotePath=false", ...args];
    return new Promise((resolve, reject) => {
      execFile(
        "git",
        fullArgs,
        { cwd, env, timeout, maxBuffer: 1024 * 1024, windowsHide: true, shell: false, encoding: "utf8" },
        (error, stdout, stderr) => {
          if (error) {
            const errno = (error as NodeJS.ErrnoException).code;
            if (errno === "ENOENT" && (error as NodeJS.ErrnoException).path === "git") {
              reject(new GitUnavailableError("The git executable was not found on PATH."));
              return;
            }
            if (typeof (error as { code?: unknown }).code === "number") {
              resolve({ exitCode: (error as { code: number }).code, stdout, stderr });
              return;
            }
            reject(error instanceof Error ? error : new Error("git execution failed"));
            return;
          }
          resolve({ exitCode: 0, stdout, stderr });
        },
      );
    });
  };
}
