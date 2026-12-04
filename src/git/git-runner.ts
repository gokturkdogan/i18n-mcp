import { execFile } from "node:child_process";
import { devNull } from "node:os";

/**
 * Hardened, read-only Git runner (GIT_SCOPE_POLICY.md §4, ADR-033).
 *
 * - execFile with an argument array; never a shell (REQ-SEC-002).
 * - Narrow subcommand allowlist; `config`, `ls-files` and `version` are
 *   further restricted to ONE exact argument list each.
 * - Option guard: options that could write files, run helpers, redirect the
 *   repository or inject configuration are rejected before the `--` separator.
 * - Global hardening on every call: no pager, no optional locks, lazy object
 *   fetching disabled (partial clones), all remote protocols disallowed, fsmonitor and
 *   untracked cache disabled, no external diff, global/system attribute
 *   files disabled.
 * - `status`/`diff-index` additionally REQUIRE (a) the empty tree as the only
 *   in-tree attribute source and (b) explicit neutralization of every filter
 *   driver configured for the repository, so no attribute source (in-tree,
 *   .git/info/attributes, core.attributesFile, system) can run a clean/smudge/
 *   process filter (PHASE 02 hardening evidence, GIT_SCOPE_POLICY §4.3).
 * - Sanitized environment; bounded output and execution time.
 * - Minimum version + feature probe before the first call (fail closed).
 */

// `diff-index` (plumbing) is used instead of porcelain `diff`: in PHASE 02 testing, `git diff HEAD`
// rewrote .git/index (same bytes, new mtime) even with --no-optional-locks; diff-index did not.
export const ALLOWED_SUBCOMMANDS = new Set(["rev-parse", "symbolic-ref", "status", "diff-index", "cat-file", "check-ignore", "ls-files", "config", "version"]);
const ATTRIBUTE_SENSITIVE = new Set(["status", "diff-index"]);
/** Subcommands that may only be called with exactly these arguments. */
const EXACT_ARGS: Record<string, readonly string[]> = {
  config: ["config", "-z", "--get-regexp", "^filter\\."],
  "ls-files": ["ls-files", "-z", "-v"],
  version: ["version"],
};
const FORBIDDEN_OPTION = /^(--output|--ext-diff|--textconv|--exec-path|--upload-pack|--receive-pack|--open-files-in-pager|--paginate|--git-dir|--work-tree|--namespace|--super-prefix|--config-env|-c$|-C$|-O)/;
const FILTER_OVERRIDE = /^filter\.[^=\n\0]+\.(clean|smudge|process)=$|^filter\.[^=\n\0]+\.required=false$/;

/** Lowest Git version on which the engine has been verified (OD-032). */
export const MINIMUM_GIT_VERSION = "2.54.0";

const ENV_ALLOWLIST = ["PATH", "Path", "HOME", "USERPROFILE", "SystemRoot", "SYSTEMROOT", "TMPDIR", "TEMP", "TMP", "PATHEXT"];

export const EMPTY_TREE = { sha1: "4b825dc642cb6eb9a060e54bf8d69288fbee4904", sha256: "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321" } as const;

export interface GitResult {
  exitCode: number;
  stdout: string;
  stdoutBytes: Buffer;
  stderr: string;
}

export interface GitCallOptions {
  /** Required for status/diff-index: tree-ish used as the ONLY in-tree attribute source (pass the empty tree). */
  attrSource?: string;
  /** Required for status/diff-index: `-c` values neutralizing every configured filter driver (may be empty). */
  filterOverrides?: readonly string[];
  /** Bytes written to Git's stdin (used for NUL-delimited path lists, e.g. check-ignore --stdin -z). */
  input?: Buffer;
}

export class GitUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitUnavailableError";
  }
}

export type GitFailureKind = "timeout" | "output-limit" | "rejected" | "spawn" | "unsupported";

export class GitExecutionError extends Error {
  readonly kind: GitFailureKind;
  constructor(kind: GitFailureKind, message: string) {
    super(message);
    this.name = "GitExecutionError";
    this.kind = kind;
  }
}

export type GitRunner = (args: readonly string[], cwd: string, options?: GitCallOptions) => Promise<GitResult>;

export function buildGitEnv(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ENV_ALLOWLIST) {
    const value = source[key];
    if (value !== undefined) env[key] = value;
  }
  env.GIT_OPTIONAL_LOCKS = "0";
  env.GIT_TERMINAL_PROMPT = "0";
  env.GIT_NO_LAZY_FETCH = "1";
  env.GIT_ATTR_NOSYSTEM = "1";
  env.GIT_PAGER = "cat";
  env.PAGER = "cat";
  env.LC_ALL = "C";
  return env;
}

/** Validates arguments before execution. Exported for tests. */
export function checkGitArgs(args: readonly string[], options: GitCallOptions = {}): string | null {
  const subcommand = args[0];
  if (subcommand === undefined || !ALLOWED_SUBCOMMANDS.has(subcommand)) return `Git subcommand not allowlisted: ${String(subcommand)}`;
  const exact = EXACT_ARGS[subcommand];
  if (exact && (args.length !== exact.length || args.some((a, i) => a !== exact[i]))) return `${subcommand} is only allowed as: git ${exact.join(" ")}`;
  const separator = args.indexOf("--");
  const optionPart = separator === -1 ? args.slice(1) : args.slice(1, separator);
  for (const arg of optionPart) {
    if (FORBIDDEN_OPTION.test(arg)) return `Git option not allowed: ${arg}`;
    if (arg.includes("\0")) return "NUL byte in Git argument";
  }
  for (const arg of separator === -1 ? [] : args.slice(separator + 1)) if (arg.includes("\0")) return "NUL byte in Git path argument";
  for (const o of options.filterOverrides ?? []) if (!FILTER_OVERRIDE.test(o)) return `invalid filter override: ${o}`;
  if (ATTRIBUTE_SENSITIVE.has(subcommand)) {
    if (!options.attrSource || !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(options.attrSource)) return `${subcommand} requires an object-id attribute source`;
    if (!Array.isArray(options.filterOverrides)) return `${subcommand} requires explicit filter-driver neutralization`;
  }
  return null;
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export interface RunnerOptions {
  timeoutMs?: number;
  maxOutputBytes?: number;
  env?: NodeJS.ProcessEnv;
  /** Override for tests only. */
  minimumVersion?: string;
}

export function createGitRunner(options: RunnerOptions = {}): GitRunner {
  const timeout = options.timeoutMs ?? 15_000;
  const maxBuffer = options.maxOutputBytes ?? 32 * 1024 * 1024;
  const env = buildGitEnv(options.env ?? process.env);
  const minimum = options.minimumVersion ?? MINIMUM_GIT_VERSION;

  const globalArgs = (callOptions: GitCallOptions): string[] => [
    "--no-pager",
    "--no-optional-locks",
    "--no-lazy-fetch",
    ...(callOptions.attrSource ? [`--attr-source=${callOptions.attrSource}`] : []),
    "-c",
    "core.fsmonitor=false",
    "-c",
    "core.untrackedCache=false",
    "-c",
    "core.quotePath=false",
    "-c",
    `core.attributesFile=${devNull}`,
    "-c",
    "diff.external=",
    "-c",
    "protocol.allow=never",
    "-c",
    "status.submoduleSummary=false",
    "-c",
    "submodule.recurse=false",
    ...(callOptions.filterOverrides ?? []).flatMap((o) => ["-c", o]),
  ];

  const runGit = (fullArgs: string[], cwd: string, input: Buffer | undefined, limits: { timeout: number; maxBuffer: number }): Promise<GitResult> =>
    new Promise((resolve, reject) => {
      const child = execFile(
        "git",
        fullArgs,
        { cwd, env, timeout: limits.timeout, killSignal: "SIGKILL", maxBuffer: limits.maxBuffer, windowsHide: true, shell: false, encoding: "buffer" },
        (error, stdout, stderr) => {
          const out = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
          const err = (Buffer.isBuffer(stderr) ? stderr : Buffer.from(stderr)).toString("utf8");
          if (error) {
            const e = error as NodeJS.ErrnoException & { killed?: boolean; code?: unknown };
            if (e.code === "ENOENT" && e.path === "git") return reject(new GitUnavailableError("The git executable was not found on PATH."));
            if (e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return reject(new GitExecutionError("output-limit", `Git output exceeded ${limits.maxBuffer} bytes.`));
            if (e.killed) return reject(new GitExecutionError("timeout", `Git did not finish within ${limits.timeout} ms.`));
            if (typeof e.code === "number") return resolve({ exitCode: e.code, stdout: out.toString("utf8"), stdoutBytes: out, stderr: err });
            return reject(new GitExecutionError("spawn", "git execution failed"));
          }
          resolve({ exitCode: 0, stdout: out.toString("utf8"), stdoutBytes: out, stderr: err });
        },
      );
      child.stdin?.on("error", () => undefined);
      child.stdin?.end(input ?? Buffer.alloc(0));
    });

  // One-time compatibility probe: every global hardening option must be accepted
  // (an unknown option exits 129) and the version must be at least the minimum.
  let probe: Promise<void> | undefined;
  const ensureCompatible = (cwd: string): Promise<void> => {
    probe ??= runGit([...globalArgs({ attrSource: EMPTY_TREE.sha1 }), "version"], cwd, undefined, { timeout: 10_000, maxBuffer: 64 * 1024 }).then((r) => {
      const m = r.stdout.match(/git version (\d+\.\d+\.\d+)/);
      if (r.exitCode !== 0 || !m) throw new GitExecutionError("unsupported", "Git rejected the required hardening options (Git too old or unsupported build).");
      if (compareVersions(m[1] as string, minimum) < 0) {
        throw new GitExecutionError("unsupported", `Git ${m[1] as string} is below the minimum verified version ${minimum}.`);
      }
    });
    // Only a definitive "unsupported" verdict is cached; transient failures are retried on the next call.
    probe.catch((error: unknown) => {
      if (!(error instanceof GitExecutionError && error.kind === "unsupported")) probe = undefined;
    });
    return probe;
  };

  return async (args, cwd, callOptions = {}) => {
    const problem = checkGitArgs(args, callOptions);
    if (problem) throw new GitExecutionError("rejected", problem);
    await ensureCompatible(cwd);
    return runGit([...globalArgs(callOptions), ...args], cwd, callOptions.input, { timeout, maxBuffer });
  };
}
