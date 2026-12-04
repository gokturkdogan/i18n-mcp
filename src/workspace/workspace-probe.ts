import { realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { GitUnavailableError, type GitRunner } from "../git/git-runner.js";
import type { ErrorCode } from "../errors.js";
import { containsControlCharacters } from "../security/paths.js";

/**
 * Diagnostic-level workspace identification and validation (OD-004,
 * ARCHITECTURE.md §4.1). Read-only: it runs only `git rev-parse` and
 * `git symbolic-ref`, never scans source files and never writes anything.
 *
 * process.cwd() is reported but never used as a resolution source.
 */

export const WORKSPACE_ENV = "LOCALIZATION_MCP_WORKSPACE";

export type CandidateSource = "argument" | "environment" | "roots";

export interface CandidateReport {
  source: CandidateSource;
  input: string;
  /** "unavailable": the source carries no usable path (e.g. an uninterpolated ${...} placeholder); it is ignored, never resolved. */
  status: "valid" | "invalid" | "forbidden" | "unavailable";
  reasonCode?: ErrorCode;
  reason?: string;
  canonicalPath?: string;
  repositoryRoot?: string;
  nestedInRepository?: boolean;
  symlinkResolved?: boolean;
  branch?: string | null;
  headOid?: string | null;
  headState?: "valid" | "unborn";
}

export interface RootsInfo {
  status: "ok" | "not-advertised" | "not-requested" | "error" | "timeout";
  uris: string[];
  error?: string;
}

export interface WorkspaceProbeReport {
  resolution: {
    status: "resolved" | "not-specified" | "ambiguous" | "invalid";
    code?: ErrorCode;
    message: string;
    repositoryRoot?: string;
    sources?: CandidateSource[];
  };
  candidates: CandidateReport[];
  roots: RootsInfo;
  environment: { variable: string; present: boolean; uninterpolatedPlaceholder: boolean };
  processCwd: { path: string; usedForResolution: false };
  installDirectory: string;
  notes: string[];
  /** A diagnostic validation result is never permission to operate on a repository. */
  authorization: "none";
}

export interface ProbeContext {
  git: GitRunner;
  /** Canonical MCP installation directory; a target must not equal, contain or be inside it. */
  installDir: string;
  homedir: string;
  allowedRoots: readonly string[];
  cwd: string;
  envValue: string | undefined;
  roots: RootsInfo;
}

const MAX_PATH_LENGTH = 4096;

function isWithin(child: string, parent: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function fail(report: CandidateReport, status: "invalid" | "forbidden", code: ErrorCode, reason: string): CandidateReport {
  return { ...report, status, reasonCode: code, reason };
}

async function canonicalOrSelf(p: string): Promise<string> {
  try {
    return await realpath(p);
  } catch {
    return resolve(p);
  }
}

export async function validateCandidate(
  source: CandidateSource,
  input: string,
  ctx: Pick<ProbeContext, "git" | "installDir" | "homedir" | "allowedRoots">,
): Promise<CandidateReport> {
  const base: CandidateReport = { source, input, status: "invalid" };

  if (input.length === 0 || input.length > MAX_PATH_LENGTH) {
    return fail(base, "invalid", "INVALID_INPUT", "Path is empty or too long.");
  }
  if (containsControlCharacters(input)) {
    return fail(base, "invalid", "INVALID_INPUT", "Path contains control characters.");
  }
  if (!isAbsolute(input)) {
    return fail(base, "invalid", "WORKSPACE_INVALID", "Path must be absolute; relative paths are never resolved against process.cwd().");
  }
  if (input.split(/[\\/]+/).includes("..")) {
    return fail(base, "invalid", "PATH_ESCAPE", "Path contains '..' segments; supply the canonical path instead.");
  }

  let canonicalPath: string;
  try {
    canonicalPath = await realpath(input);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "unknown";
    return fail(base, "invalid", "WORKSPACE_INVALID", `Path cannot be resolved (${code}).`);
  }
  const report: CandidateReport = { ...base, canonicalPath, symlinkResolved: canonicalPath !== resolve(input) };

  try {
    if (!(await stat(canonicalPath)).isDirectory()) {
      return fail(report, "invalid", "WORKSPACE_INVALID", "Path is not a directory.");
    }
  } catch {
    return fail(report, "invalid", "WORKSPACE_INVALID", "Path cannot be inspected.");
  }

  let topLevel: string;
  try {
    const result = await ctx.git(["rev-parse", "--is-bare-repository", "--show-toplevel"], canonicalPath);
    const lines = result.stdout.split("\n").map((l) => l.trim()).filter(Boolean);
    if (result.exitCode !== 0 || lines[0] !== "false" || !lines[1]) {
      return fail(report, "invalid", "WORKSPACE_INVALID", "Path is not inside a Git working tree (or the repository is bare).");
    }
    topLevel = lines[1];
  } catch (error) {
    if (error instanceof GitUnavailableError) return fail(report, "invalid", "GIT_UNAVAILABLE", error.message);
    return fail(report, "invalid", "WORKSPACE_INVALID", "Git could not inspect the path.");
  }

  const repositoryRoot = await canonicalOrSelf(topLevel);
  const withRoot: CandidateReport = {
    ...report,
    repositoryRoot,
    nestedInRepository: repositoryRoot !== canonicalPath,
  };

  const installDir = await canonicalOrSelf(ctx.installDir);
  if (isWithin(repositoryRoot, installDir) || isWithin(installDir, repositoryRoot)) {
    return fail(withRoot, "forbidden", "WORKSPACE_FORBIDDEN", "Target repository equals, contains or is inside the Localization MCP installation directory.");
  }
  const home = await canonicalOrSelf(ctx.homedir);
  if (repositoryRoot === home || repositoryRoot === resolve(sep)) {
    return fail(withRoot, "forbidden", "WORKSPACE_FORBIDDEN", "Target repository root is the home directory or filesystem root; refusing broad scope.");
  }
  if (ctx.allowedRoots.length > 0) {
    const allowed = await Promise.all(ctx.allowedRoots.map(canonicalOrSelf));
    if (!allowed.some((root) => isWithin(repositoryRoot, root))) {
      return fail(withRoot, "forbidden", "WORKSPACE_FORBIDDEN", "Canonical repository root is outside the configured workspace.allowedRoots.");
    }
  }

  let branch: string | null = null;
  let headOid: string | null = null;
  try {
    const ref = await ctx.git(["symbolic-ref", "--short", "-q", "HEAD"], repositoryRoot);
    branch = ref.exitCode === 0 ? ref.stdout.trim() || null : null;
    const head = await ctx.git(["rev-parse", "--verify", "-q", "HEAD"], repositoryRoot);
    headOid = head.exitCode === 0 ? head.stdout.trim() || null : null;
  } catch {
    // Branch/HEAD details are informational in PHASE 01.
  }

  return { ...withRoot, status: "valid", branch, headOid, headState: headOid ? "valid" : "unborn" };
}

export function looksUninterpolated(value: string): boolean {
  return /\$\{[^}]*\}/.test(value);
}

export async function probeWorkspace(argumentPath: string | undefined, ctx: ProbeContext): Promise<WorkspaceProbeReport> {
  const notes: string[] = [];
  const candidates: CandidateReport[] = [];
  const envPresent = ctx.envValue !== undefined && ctx.envValue !== "";
  const envPlaceholder = envPresent && looksUninterpolated(ctx.envValue as string);

  if (argumentPath !== undefined) candidates.push(await validateCandidate("argument", argumentPath, ctx));
  if (envPresent) {
    if (envPlaceholder) {
      candidates.push({
        source: "environment",
        input: ctx.envValue as string,
        status: "unavailable",
        reasonCode: "WORKSPACE_INVALID",
        reason: "Value still contains a ${...} placeholder: the host did not interpolate it. It is ignored (never resolved against any directory).",
      });
      notes.push(
        `${WORKSPACE_ENV} arrived uninterpolated. Either remove the "env" entry from the Cursor MCP configuration, or rely on workspacePath/roots.`,
      );
    } else {
      candidates.push(await validateCandidate("environment", ctx.envValue as string, ctx));
    }
  }
  if (ctx.roots.status === "ok") {
    for (const uri of ctx.roots.uris) {
      let path: string;
      try {
        const url = new URL(uri);
        if (url.protocol !== "file:") throw new Error("not a file URI");
        path = fileURLToPath(url);
      } catch {
        candidates.push({ source: "roots", input: uri, status: "invalid", reasonCode: "WORKSPACE_INVALID", reason: "Root is not a valid file:// URI." });
        continue;
      }
      candidates.push(await validateCandidate("roots", path, ctx));
    }
  }

  const report = (resolution: WorkspaceProbeReport["resolution"]): WorkspaceProbeReport => ({
    resolution,
    candidates,
    roots: ctx.roots,
    environment: { variable: WORKSPACE_ENV, present: envPresent, uninterpolatedPlaceholder: envPlaceholder },
    processCwd: { path: ctx.cwd, usedForResolution: false },
    installDirectory: ctx.installDir,
    notes,
    authorization: "none",
  });

  // Explicit sources (argument, environment) must be valid if supplied: no silent fallback.
  const explicit = candidates.filter((c) => c.source !== "roots" && c.status !== "unavailable");
  const badExplicit = explicit.find((c) => c.status !== "valid");
  if (badExplicit) {
    return report({
      status: "invalid",
      code: badExplicit.reasonCode ?? "WORKSPACE_INVALID",
      message: `The ${badExplicit.source} workspace candidate was rejected: ${badExplicit.reason ?? "invalid"}`,
    });
  }

  const explicitRoots = [...new Set(explicit.map((c) => c.repositoryRoot as string))];
  const rootRepos = [...new Set(candidates.filter((c) => c.source === "roots" && c.status === "valid").map((c) => c.repositoryRoot as string))];
  if (ctx.roots.status === "ok" && rootRepos.length < ctx.roots.uris.length) {
    notes.push("Some MCP roots are not valid Git working trees or were rejected; see candidates.");
  }

  if (explicitRoots.length > 1) {
    return report({ status: "ambiguous", code: "WORKSPACE_AMBIGUOUS", message: "Argument and environment identify different repositories." });
  }
  if (explicitRoots.length === 1) {
    const root = explicitRoots[0] as string;
    if (rootRepos.length > 0 && !rootRepos.includes(root)) {
      return report({
        status: "ambiguous",
        code: "WORKSPACE_AMBIGUOUS",
        message: "The explicitly supplied repository is not one of the host's workspace roots.",
      });
    }
    const sources = candidates.filter((c) => c.status === "valid" && c.repositoryRoot === root).map((c) => c.source);
    return report({ status: "resolved", message: "Workspace resolved and validated.", repositoryRoot: root, sources: [...new Set(sources)] });
  }
  if (rootRepos.length === 1) {
    return report({ status: "resolved", message: "Workspace resolved from the host's single workspace root.", repositoryRoot: rootRepos[0] as string, sources: ["roots"] });
  }
  if (rootRepos.length > 1) {
    return report({
      status: "ambiguous",
      code: "WORKSPACE_AMBIGUOUS",
      message: "Multiple workspace roots are open; supply workspacePath explicitly to choose one.",
    });
  }
  return report({
    status: "not-specified",
    code: "WORKSPACE_NOT_SPECIFIED",
    message: "No workspace source is available. Supply workspacePath (absolute) or open a single-folder Git workspace.",
  });
}
