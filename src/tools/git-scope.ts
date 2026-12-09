import { z } from "zod";
import type { Config } from "../config/schema.js";
import { LocalizationMcpError } from "../errors.js";
import { collectScope, type ScopeFile } from "../scope/scope-engine.js";
import { compareWithFresh, type ScopeSnapshot, type ValidationReason, type ValidationStatus } from "../scope/scope-store.js";
import { probeWorkspace, validateCandidate, WORKSPACE_ENV } from "../workspace/workspace-probe.js";
import { guarded, requireValidConfig, textAndStructured, type ToolContext } from "./context.js";
import { fetchRoots } from "./workspace-probe.js";

/**
 * Read-only Git scope tools (PHASE 02, MCP_TOOL_CONTRACTS §0a).
 * None of them modifies the repository, the index or any reference; none
 * creates authorization for future mutations.
 */

export const SCAN_TOOL = "localization_scan_git_scope";
export const GET_TOOL = "localization_get_git_scope";
export const VALIDATE_TOOL = "localization_validate_git_scope";
export const NARROW_TOOL = "localization_narrow_git_scope";

const SEMANTIC_NOTE =
  "Changed ranges are raw Git-scope evidence (file and line level). They are NOT localization candidates: occurrence-level eligibility (new vs moved/copied/reformatted text) is decided in PHASE 04.";

const ScopeId = z.string().min(1).max(64).describe("Server-generated scopeId returned by localization_scan_git_scope or localization_narrow_git_scope.");

const RangeOut = z.object({
  kind: z.enum(["added", "modified"]),
  startLine: z.int(),
  endLine: z.int(),
  startOffset: z.int(),
  endOffset: z.int(),
  baseStartLine: z.int(),
  baseEndLine: z.int(),
});

const FileOut = z.object({
  path: z.string(),
  baselinePath: z.string().nullable(),
  classification: z.string(),
  renameScore: z.int().nullable(),
  provenance: z.object({ staged: z.boolean(), unstaged: z.boolean(), untracked: z.boolean() }),
  baseline: z.object({ blobOid: z.string().nullable(), sha256: z.string().nullable(), mode: z.string().nullable() }),
  current: z.object({ sha256: z.string(), byteSize: z.int(), lineCount: z.int(), encoding: z.literal("utf-8"), bom: z.boolean(), eol: z.string(), finalNewline: z.boolean() }),
  ranges: z.array(RangeOut),
  deletions: z.array(z.object({ baseStartLine: z.int(), baseEndLine: z.int(), atCurrentLine: z.int() })),
  precision: z.literal("exact"),
  wholeFile: z.boolean(),
  renameDetection: z.enum(["git", "untracked-similarity"]).nullable(),
  copySource: z
    .object({ path: z.string(), blobOid: z.string(), sha256: z.string(), rangesVsSource: z.array(RangeOut), precision: z.enum(["exact", "coarse"]) })
    .nullable(),
});

const ExclusionOut = z.object({ path: z.string(), baselinePath: z.string().nullable(), classification: z.string(), reason: z.string(), detail: z.string().optional() });

const ScopeSummary = z.object({
  scopeId: z.string(),
  rootScopeId: z.string(),
  parentScopeId: z.string().nullable(),
  fingerprint: z.string(),
  createdAt: z.string(),
  expiresAt: z.string(),
  repository: z.object({ root: z.string(), worktreeKind: z.enum(["main", "linked"]), objectFormat: z.enum(["sha1", "sha256"]) }),
  baseline: z.object({ mode: z.literal("WORKING_TREE_VS_HEAD"), headOid: z.string(), branch: z.string().nullable(), detached: z.boolean() }),
  counts: z.object({ changedPaths: z.int(), eligibleFiles: z.int(), excludedFiles: z.int(), changedRanges: z.int(), changedLines: z.int(), deletionHunks: z.int() }),
  classificationSummary: z.record(z.string(), z.int()),
  exclusionSummary: z.record(z.string(), z.int()),
  warnings: z.array(z.string()),
  /** A stored scope is never partial (blocked scans create no scope). Responses may be truncated; the stored scope is not. */
  inventoryComplete: z.literal(true),
});

const ScanOutput = z.object({
  snapshotStatus: z.enum(["CREATED", "BLOCKED"]),
  scope: ScopeSummary.nullable(),
  eligibleFiles: z.array(z.object({ path: z.string(), classification: z.string(), ranges: z.int(), changedLines: z.int(), wholeFile: z.boolean() })),
  eligibleFilesTruncated: z.boolean(),
  blocking: z.array(z.object({ code: z.string(), message: z.string() })),
  workspace: z.object({ repositoryRoot: z.string().nullable(), sources: z.array(z.string()), rootsStatus: z.string() }),
  semanticNote: z.string(),
  authorization: z.literal("none"),
});

const GetOutput = z.object({
  scope: ScopeSummary,
  files: z.array(FileOut),
  filesTruncated: z.boolean(),
  excluded: z.array(ExclusionOut),
  excludedTruncated: z.boolean(),
  totals: z.object({ files: z.int(), excluded: z.int(), returnedFiles: z.int(), returnedExcluded: z.int() }),
  responseNote: z.string(),
  narrowing: z.object({ parentFingerprint: z.string(), removedPaths: z.array(z.string()) }).nullable(),
  semanticNote: z.string(),
  authorization: z.literal("none"),
});

const ValidateOutput = z.object({
  scopeId: z.string(),
  status: z.enum(["VALID", "STALE", "EXPIRED", "UNKNOWN_SCOPE", "REPOSITORY_UNAVAILABLE", "UNSAFE_REPOSITORY_STATE", "VALIDATION_FAILED"]),
  reasons: z.array(z.object({ code: z.string(), detail: z.string(), paths: z.array(z.string()).optional() })),
  fingerprint: z.string().nullable(),
  checkedAt: z.string(),
  note: z.string(),
});

const NarrowInput = z
  .strictObject({
    scopeId: ScopeId,
    keepPaths: z.array(z.string().min(1).max(4096)).max(5000).optional().describe("Paths (already eligible in the parent) to keep."),
    removePaths: z.array(z.string().min(1).max(4096)).max(5000).optional().describe("Paths (already eligible in the parent) to remove."),
  })
  .refine((v) => (v.keepPaths === undefined) !== (v.removePaths === undefined), "Provide exactly one of keepPaths or removePaths.");

function summarize(scope: ScopeSnapshot): z.infer<typeof ScopeSummary> {
  const classificationSummary: Record<string, number> = {};
  for (const e of scope.inventory) classificationSummary[e.classification] = (classificationSummary[e.classification] ?? 0) + 1;
  const exclusionSummary: Record<string, number> = {};
  for (const e of scope.excluded) exclusionSummary[e.reason] = (exclusionSummary[e.reason] ?? 0) + 1;
  return {
    scopeId: scope.scopeId,
    rootScopeId: scope.rootScopeId,
    parentScopeId: scope.parentScopeId,
    fingerprint: scope.fingerprint,
    createdAt: scope.createdAt,
    expiresAt: scope.expiresAt,
    repository: { root: scope.repository.root, worktreeKind: scope.repository.worktreeKind, objectFormat: scope.repository.objectFormat },
    baseline: { ...scope.baseline },
    counts: {
      changedPaths: scope.inventory.length,
      eligibleFiles: scope.files.length,
      excludedFiles: scope.excluded.length,
      changedRanges: scope.files.reduce((n, f) => n + f.ranges.length, 0),
      changedLines: scope.files.reduce((n, f) => n + changedLines(f), 0),
      deletionHunks: scope.files.reduce((n, f) => n + f.deletions.length, 0),
    },
    classificationSummary,
    exclusionSummary,
    warnings: [...scope.warnings],
    inventoryComplete: true,
  };
}

function changedLines(f: ScopeFile): number {
  return f.ranges.reduce((n, r) => n + (r.endLine - r.startLine), 0);
}

function rangeText(f: ScopeFile): string {
  if (f.ranges.length === 0) return "no changed lines";
  return f.ranges.map((r) => (r.endLine - r.startLine === 1 ? `L${r.startLine + 1}` : `L${r.startLine + 1}–${r.endLine}`) + ` ${r.kind}`).join(", ");
}

/** Bounded concurrency gate for scope operations. */
export async function withSlot<T>(ctx: ToolContext, config: Config, fn: () => Promise<T>): Promise<T> {
  if (ctx.scopeOps.active >= config.scope.maxConcurrentOperations) {
    throw new LocalizationMcpError("SCOPE_BUSY", `Too many concurrent scope operations (limit ${config.scope.maxConcurrentOperations}). Retry shortly.`, { retryable: true });
  }
  ctx.scopeOps.active += 1;
  try {
    return await fn();
  } finally {
    ctx.scopeOps.active -= 1;
  }
}

function policyAndLimits(config: Config) {
  return {
    policy: { sourceExtensions: config.scope.sourceExtensions, excludedDirectories: config.scope.excludedDirectories, maxFileBytes: config.scope.maxFileBytes },
    limits: { maxChangedFiles: config.scope.maxChangedFiles, maxFileBytes: config.scope.maxFileBytes, maxTotalBytes: config.scope.maxTotalBytes, maxEditDistance: config.scope.maxEditDistance },
  };
}

function requireScope(ctx: ToolContext, scopeId: string): ScopeSnapshot {
  const found = ctx.scopeStore.lookup(scopeId);
  if (!found.ok) {
    throw new LocalizationMcpError("SCOPE_NOT_FOUND", `Scope ${found.reason === "EXPIRED" ? "has expired" : found.reason === "MALFORMED_ID" ? "ID is malformed" : "is unknown"}. Run localization_scan_git_scope again.`, {
      details: { reason: found.reason },
    });
  }
  return found.scope;
}

export async function revalidateScope(ctx: ToolContext, config: Config, scope: ScopeSnapshot): Promise<{ status: ValidationStatus; reasons: ValidationReason[] }> {
  // Sticky: a scope family observed STALE / unsafe / unavailable / failing integrity never becomes VALID again,
  // even if the repository later returns to the captured state. A new scan is required.
  const previous = ctx.scopeStore.invalidation(scope);
  if (previous) {
    return { status: "STALE", reasons: [{ code: "PREVIOUSLY_INVALIDATED", detail: `scope family invalidated at ${previous.at}; run a new scan` }, ...previous.reasons] };
  }
  const result = await revalidateFresh(ctx, config, scope);
  if (["STALE", "UNSAFE_REPOSITORY_STATE", "REPOSITORY_UNAVAILABLE"].includes(result.status) || result.reasons.some((r) => r.code === "INTEGRITY_FAILURE")) {
    ctx.scopeStore.invalidate(scope, result.reasons);
  }
  return result;
}

async function revalidateFresh(ctx: ToolContext, config: Config, scope: ScopeSnapshot): Promise<{ status: ValidationStatus; reasons: ValidationReason[] }> {
  const candidate = await validateCandidate("argument", scope.repository.root, {
    git: ctx.git,
    installDir: ctx.installDir,
    homedir: ctx.homedir,
    allowedRoots: config.workspace.allowedRoots,
  });
  if (candidate.status !== "valid" || candidate.repositoryRoot !== scope.repository.root) {
    return { status: "REPOSITORY_UNAVAILABLE", reasons: [{ code: "REPOSITORY_IDENTITY_CHANGED", detail: candidate.reason ?? "repository root no longer resolves to the same canonical root" }] };
  }
  const { policy, limits } = policyAndLimits(config);
  const fresh = await collectScope(ctx.git, scope.repository.root, policy, limits);
  if (fresh.kind === "blocked") {
    const unsafe = fresh.blocking.some((b) => ["NO_HEAD", "UNMERGED_ENTRIES", "OPERATION_IN_PROGRESS", "SPARSE_CHECKOUT_UNSUPPORTED"].includes(b.code));
    return {
      status: unsafe ? "UNSAFE_REPOSITORY_STATE" : "VALIDATION_FAILED",
      reasons: fresh.blocking.map((b): ValidationReason => ({ code: unsafe ? "UNSAFE_STATE" : "SCAN_FAILED", detail: `${b.code}: ${b.message}` })),
    };
  }
  const reasons = compareWithFresh(scope, fresh.evidence);
  if (reasons.some((r) => r.code === "INTEGRITY_FAILURE")) return { status: "VALIDATION_FAILED", reasons };
  return { status: reasons.length === 0 ? "VALID" : "STALE", reasons };
}

export function registerGitScopeTools(ctx: ToolContext): void {
  const ro = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

  ctx.server.registerTool(
    SCAN_TOOL,
    {
      title: "Scan Git scope (read-only)",
      description:
        "Resolves the active repository (explicit workspacePath, LOCALIZATION_MCP_WORKSPACE, MCP roots) and creates an immutable, server-owned Git scope snapshot of the NET working-tree changes vs HEAD (staged + unstaged + non-ignored untracked). Read-only: no file, index or reference is modified. Returns file/line-range evidence only, not localization candidates.",
      inputSchema: z.strictObject({
        workspacePath: z.string().min(1).max(4096).optional().describe("Absolute path of the repository open in Cursor."),
        useRoots: z.boolean().default(true).describe("Also consult MCP roots/list when the client advertises it."),
      }),
      outputSchema: ScanOutput,
      annotations: { ...ro, idempotentHint: false },
    },
    (args) =>
      guarded(ctx, SCAN_TOOL, async () => {
        const config = requireValidConfig(ctx);
        return withSlot(ctx, config, async () => {
          const roots = args.useRoots ? await fetchRoots(ctx, config.diagnostics.rootsTimeoutMs) : { status: "not-requested" as const, uris: [] };
          const ws = await probeWorkspace(args.workspacePath, {
            git: ctx.git,
            installDir: ctx.installDir,
            homedir: ctx.homedir,
            allowedRoots: config.workspace.allowedRoots,
            cwd: ctx.cwd,
            envValue: ctx.env[WORKSPACE_ENV],
            roots,
          });
          if (ws.resolution.status !== "resolved" || !ws.resolution.repositoryRoot) {
            throw new LocalizationMcpError(ws.resolution.code ?? "WORKSPACE_INVALID", ws.resolution.message, {
              details: { candidates: ws.candidates.map((c) => ({ source: c.source, status: c.status, reasonCode: c.reasonCode, reason: c.reason })) },
            });
          }
          const root = ws.resolution.repositoryRoot;
          const workspace = { repositoryRoot: root, sources: ws.resolution.sources ?? [], rootsStatus: roots.status };
          const { policy, limits } = policyAndLimits(config);
          const outcome = await collectScope(ctx.git, root, policy, limits);
          if (outcome.kind === "blocked") {
            ctx.logger.warn("git scope scan blocked", { codes: outcome.blocking.map((b) => b.code) });
            const structured: z.infer<typeof ScanOutput> = {
              snapshotStatus: "BLOCKED",
              scope: null,
              eligibleFiles: [],
              eligibleFilesTruncated: false,
              blocking: outcome.blocking,
              workspace,
              semanticNote: SEMANTIC_NOTE,
              authorization: "none",
            };
            const text = [`Git scope BLOCKED for ${root}:`, ...outcome.blocking.map((b) => `- ${b.code}: ${b.message}`), "No scope was created."].join("\n");
            return textAndStructured(text, structured);
          }
          const scope = ctx.scopeStore.create(outcome.evidence);
          ctx.logger.info("git scope created", { scopeId: scope.scopeId, files: scope.files.length, excluded: scope.excluded.length });
          const max = config.scope.maxResponseFiles;
          const summary = summarize(scope);
          const structured: z.infer<typeof ScanOutput> = {
            snapshotStatus: "CREATED",
            scope: summary,
            eligibleFiles: scope.files.slice(0, max).map((f) => ({ path: f.path, classification: f.classification, ranges: f.ranges.length, changedLines: changedLines(f), wholeFile: f.wholeFile })),
            eligibleFilesTruncated: scope.files.length > max,
            blocking: [],
            workspace,
            semanticNote: SEMANTIC_NOTE,
            authorization: "none",
          };
          const text = [
            `Git scope CREATED: ${scope.scopeId}`,
            `Repository: ${root} @ ${scope.baseline.branch ?? "detached HEAD"} (HEAD ${scope.baseline.headOid.slice(0, 12)}) · fingerprint ${scope.fingerprint.slice(0, 16)}`,
            `Changed paths ${summary.counts.changedPaths} · eligible files ${summary.counts.eligibleFiles} · excluded ${summary.counts.excludedFiles} · changed ranges ${summary.counts.changedRanges} (${summary.counts.changedLines} lines)`,
            ...scope.files.slice(0, 20).map((f) => `+ ${f.path} [${f.classification}] ${rangeText(f)}`),
            ...(scope.files.length > 20 ? [`… ${scope.files.length - 20} more eligible file(s)`] : []),
            ...scope.excluded.slice(0, 20).map((e) => `- ${e.path} [${e.classification}] excluded: ${e.reason}`),
            ...(scope.excluded.length > 20 ? [`… ${scope.excluded.length - 20} more excluded path(s)`] : []),
            ...scope.warnings.map((w) => `Warning: ${w}`),
            SEMANTIC_NOTE,
          ].join("\n");
          return textAndStructured(text, structured);
        });
      }),
  );

  ctx.server.registerTool(
    GET_TOOL,
    {
      title: "Get Git scope (read-only)",
      description: "Returns the summary, eligible files with changed line ranges and excluded paths of ONE existing server-owned scope. Never returns file contents or files outside the scope.",
      inputSchema: z.strictObject({ scopeId: ScopeId }),
      outputSchema: GetOutput,
      annotations: { ...ro, idempotentHint: true },
    },
    (args) =>
      guarded(ctx, GET_TOOL, () => {
        const config = requireValidConfig(ctx);
        const scope = requireScope(ctx, args.scopeId);
        const max = config.scope.maxResponseFiles;
        const structured: z.infer<typeof GetOutput> = {
          scope: summarize(scope),
          files: scope.files.slice(0, max).map((f) => structuredClone(f)),
          filesTruncated: scope.files.length > max,
          excluded: scope.excluded.slice(0, max).map((e) => ({ ...e })),
          excludedTruncated: scope.excluded.length > max,
          totals: { files: scope.files.length, excluded: scope.excluded.length, returnedFiles: Math.min(max, scope.files.length), returnedExcluded: Math.min(max, scope.excluded.length) },
          responseNote: "This response may list fewer items than the scope (see totals). Future phases consume the server-owned scope by scopeId, never this response.",
          narrowing: scope.narrowing ? { parentFingerprint: scope.narrowing.parentFingerprint, removedPaths: [...scope.narrowing.removedPaths] } : null,
          semanticNote: SEMANTIC_NOTE,
          authorization: "none",
        };
        const text = [
          `Git scope ${scope.scopeId}${scope.parentScopeId ? ` (narrowed from ${scope.parentScopeId})` : ""} · expires ${scope.expiresAt}`,
          `HEAD ${scope.baseline.headOid.slice(0, 12)} on ${scope.baseline.branch ?? "detached HEAD"} · ${scope.files.length} eligible file(s), ${scope.excluded.length} excluded`,
          ...scope.files.slice(0, 50).map((f) => `+ ${f.path}${f.baselinePath && f.baselinePath !== f.path ? ` (from ${f.baselinePath})` : ""} [${f.classification}] ${rangeText(f)}`),
          ...(scope.files.length > 50 ? [`… ${scope.files.length - 50} more (see structuredContent)`] : []),
          "Line numbers in this text are 1-based and inclusive; structured ranges are 0-based, half-open.",
        ].join("\n");
        return Promise.resolve(textAndStructured(text, structured));
      }),
  );

  ctx.server.registerTool(
    VALIDATE_TOOL,
    {
      title: "Revalidate Git scope (read-only)",
      description:
        "Re-checks an existing scope against the current repository (identity, HEAD, branch, index, changed-path inventory, file contents). A stale scope stays stale; a changed repository needs a new scan.",
      inputSchema: z.strictObject({ scopeId: ScopeId }),
      outputSchema: ValidateOutput,
      annotations: { ...ro, idempotentHint: true },
    },
    (args) =>
      guarded(ctx, VALIDATE_TOOL, async () => {
        const config = requireValidConfig(ctx);
        const checkedAt = new Date().toISOString();
        const note = "Validation is diagnostic; a VALID result is not authorization for any mutation.";
        const found = ctx.scopeStore.lookup(args.scopeId);
        if (!found.ok) {
          const status = found.reason === "EXPIRED" ? "EXPIRED" : "UNKNOWN_SCOPE";
          return textAndStructured(`Scope ${args.scopeId}: ${status}.`, { scopeId: args.scopeId, status, reasons: [], fingerprint: null, checkedAt, note });
        }
        const result = await withSlot(ctx, config, () => revalidateScope(ctx, config, found.scope));
        const structured: z.infer<typeof ValidateOutput> = { scopeId: args.scopeId, status: result.status, reasons: result.reasons, fingerprint: found.scope.fingerprint, checkedAt, note };
        const text = [`Scope ${args.scopeId}: ${result.status}`, ...result.reasons.map((r) => `- ${r.code}: ${r.detail}${r.paths ? ` (${r.paths.slice(0, 10).join(", ")})` : ""}`), note].join("\n");
        return textAndStructured(text, structured);
      }),
  );

  ctx.server.registerTool(
    NARROW_TOOL,
    {
      title: "Narrow Git scope (read-only)",
      description:
        "Creates a child scope containing a subset of the parent's eligible files (keepPaths or removePaths). Cannot add paths or ranges; the parent must still be VALID. The parent is unchanged.",
      inputSchema: NarrowInput,
      outputSchema: z.object({ scope: ScopeSummary, removedPaths: z.array(z.string()), authorization: z.literal("none") }),
      annotations: { ...ro, idempotentHint: false },
    },
    (args) =>
      guarded(ctx, NARROW_TOOL, async () => {
        const config = requireValidConfig(ctx);
        const parent = requireScope(ctx, args.scopeId);
        const eligible = new Set(parent.files.map((f) => f.path));
        const requested = args.keepPaths ?? args.removePaths ?? [];
        const unknown = requested.filter((p) => !eligible.has(p));
        if (unknown.length > 0) {
          throw new LocalizationMcpError("SCOPE_EXPANSION_REJECTED", "Only paths already eligible in the parent scope can be referenced; narrowing can never add paths.", {
            details: { unknownPaths: unknown.slice(0, 50) },
          });
        }
        const keep = args.keepPaths ? new Set(args.keepPaths) : new Set([...eligible].filter((p) => !(args.removePaths ?? []).includes(p)));
        if (keep.size === 0) throw new LocalizationMcpError("INVALID_INPUT", "The narrowed scope would be empty.");
        if (keep.size === eligible.size) throw new LocalizationMcpError("INVALID_INPUT", "Nothing would be removed; the parent scope already has exactly these files.");
        const validation = await withSlot(ctx, config, () => revalidateScope(ctx, config, parent));
        if (validation.status !== "VALID") {
          throw new LocalizationMcpError("SCOPE_STALE", `Parent scope is ${validation.status}; narrowing requires a VALID parent. Run a new scan.`, {
            details: { reasons: validation.reasons.map((r) => r.code) },
          });
        }
        const child = ctx.scopeStore.narrow(parent, keep);
        const removedPaths = child.narrowing?.removedPaths ?? [];
        const text = `Narrowed scope ${child.scopeId} from ${parent.scopeId}: ${child.files.length} file(s) kept, ${removedPaths.length} removed (${removedPaths.slice(0, 10).join(", ")}).`;
        return textAndStructured(text, { scope: summarize(child), removedPaths, authorization: "none" });
      }),
  );
}
