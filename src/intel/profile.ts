import { randomUUID } from "node:crypto";
import type * as TS from "typescript";
import type { GitRunner } from "../git/git-runner.js";
import { readRepoState, readStatus } from "../scope/git-state.js";
import { safeReadRepoFile } from "../scope/path-policy.js";
import { canonicalJson, type ScopeSnapshot } from "../scope/scope-store.js";
import { decodeSource, sha256 } from "../scope/source-text.js";
import { detectFrameworks, manifestDependencies, MECHANISMS, packageOf, type FrameworkReport } from "./frameworks.js";
import { classifyPath, collectInventory, DiscoveryBlocked, KEY_RELEVANT_CATEGORIES, RULE_CATEGORIES, statUnchanged, type DiscoveredFile, type DiscoveryExclusion, type FileCategory, type InventoryLimits } from "./inventory.js";
import { explicitVsInferred, inferConventions, type InferredConventions } from "./key-check.js";
import { buildKeyIndex, type KeyIndex, type RuntimeLoader } from "./key-index.js";
import { nuxtContextFor, nuxtContexts, resolveAlias } from "./nuxt.js";
import { discoverRules, effectiveApplicability, type Applicability, type ReadReferenced, type RuleRecord, type RuleSourceFile } from "./rules.js";

/**
 * Repository Intelligence Profile (REPOSITORY_INTELLIGENCE §11–§12).
 *
 * profileId   — random, server-generated identity of ONE profile object (a
 *               correlation handle, not proof of integrity or authorization).
 * fingerprint — SHA-256 over the canonical evidence (no IDs, no timestamps),
 *               including a digest of the complete key index.
 *
 * Profiles are deep-frozen, held in bounded memory, expire, and are never
 * refreshed in place: once observed stale they stay stale; a new discovery
 * creates a new profile. Discovery never changes the associated Git scope.
 */

export const PROFILE_SCHEMA_VERSION = 1;

export interface ProfileInput {
  path: string;
  category: FileCategory | "referenced-document";
  sha256: string;
}

export interface ProfileEvidence {
  repository: { root: string; commonDir: string; worktreeKind: "main" | "linked"; objectFormat: "sha1" | "sha256" };
  baseline: { headOid: string; branch: string | null; detached: boolean };
  scope: { scopeId: string; rootScopeId: string; fingerprint: string; eligibleFiles: string[] };
  inventory: {
    enumerated: number;
    relevantRead: number;
    byCategory: Record<string, number>;
    notRelevant: { excludedDirectory: number; lockfile: number; otherFileTypes: number };
    excluded: DiscoveryExclusion[];
    deletedInWorkingTree: number;
  };
  rules: RuleRecord[];
  ruleApplicability: Array<{ path: string; rules: Array<{ ruleId: string; status: Applicability; reason: string }>; enforceableConstraints: string[]; conflicts: string[] }>;
  repositoryWideConstraints: string[];
  frameworks: FrameworkReport;
  localization: {
    mechanismsUsed: string[];
    helperBindings: KeyIndex["helperBindings"];
    separators: KeyIndex["separators"];
    configs: KeyIndex["configs"];
    heuristicGroups: KeyIndex["heuristicGroups"];
    /** Runtime message loading detected in code (never executed; remote messages NOT_CHECKED). */
    runtimeMessages: { count: number; loaders: RuntimeLoader[] };
  };
  inferred: InferredConventions;
  conventionConflicts: ReturnType<typeof explicitVsInferred>;
  coverage: KeyIndex["coverage"];
  indexDigest: string;
  warnings: string[];
  inputs: ProfileInput[];
}

export interface RepositoryProfile extends ProfileEvidence {
  schemaVersion: typeof PROFILE_SCHEMA_VERSION;
  profileId: string;
  createdAt: string;
  expiresAt: string;
  fingerprint: string;
}

/** Server-internal state kept next to a profile (never returned verbatim, never part of the fingerprint). */
export interface ProfileInternals {
  index: KeyIndex;
  statusRawSha256: string;
  stats: Array<Pick<DiscoveredFile, "path" | "stat">>;
}

export interface IntelLimits extends InventoryLimits {
  maxIndexedKeys: number;
  maxLocationsPerKey: number;
  maxDynamicPatterns: number;
  maxRuleReferenceDepth: number;
}

export function computeIndexDigest(index: KeyIndex): string {
  const entries = [...index.entries.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return sha256(canonicalJson({ entries, dynamic: index.dynamic, heuristics: [...index.heuristics.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)), separators: index.separators, coverage: index.coverage }));
}

export function computeProfileFingerprint(e: ProfileEvidence & { schemaVersion: number }): string {
  const { schemaVersion, repository, baseline, scope, inventory, rules, ruleApplicability, repositoryWideConstraints, frameworks, localization, inferred, conventionConflicts, coverage, indexDigest, warnings, inputs } = e;
  return sha256(canonicalJson({ schemaVersion, repository, baseline, scope, inventory, rules, ruleApplicability, repositoryWideConstraints, frameworks, localization, inferred, conventionConflicts, coverage, indexDigest, warnings, inputs }));
}

let tsModule: typeof TS | undefined;
export async function loadParser(): Promise<typeof TS> {
  // Loaded lazily: the TypeScript parser is only needed for discovery (keeps server start-up fast).
  if (!tsModule) {
    const mod = (await import("typescript")) as unknown as { default?: typeof TS } & typeof TS;
    tsModule = mod.default ?? mod;
  }
  return tsModule;
}

export type DiscoveryOutcome = { kind: "ok"; evidence: ProfileEvidence; internals: ProfileInternals } | { kind: "blocked"; code: DiscoveryBlocked["code"]; message: string };

async function collectOnce(git: GitRunner, scope: ScopeSnapshot, excludedDirectories: readonly string[], limits: IntelLimits): Promise<{ evidence: ProfileEvidence; internals: ProfileInternals; readFiles: DiscoveredFile[] }> {
  const ts = await loadParser();
  const root = scope.repository.root;
  const inv = await collectInventory(git, root, excludedDirectories, limits);
  if (inv.state.headOid !== scope.baseline.headOid || inv.state.branch !== scope.baseline.branch) {
    throw new DiscoveryBlocked("INCONSISTENT_STATE", "HEAD or branch differs from the associated Git scope; revalidate or rescan the scope.");
  }
  const readFiles: DiscoveredFile[] = [...inv.files];
  const extraInputs: ProfileInput[] = [];
  const byPath = new Map(inv.files.map((f) => [f.path, f]));

  const readReferenced: ReadReferenced = async (path) => {
    const known = byPath.get(path);
    if (known) return { ok: true, file: { path, category: known.category, text: known.text, sha256: known.sha256, byteSize: known.byteSize } };
    if (!inv.allPaths.has(path)) return { ok: false, status: "NOT_IN_INVENTORY" };
    const cls = classifyPath(path, excludedDirectories);
    if (cls.kind === "excluded" || (cls.kind === "irrelevant" && cls.why !== "otherFileTypes")) return { ok: false, status: "UNREADABLE" };
    const read = await safeReadRepoFile(root, path, limits.maxRuleFileBytes);
    if (!read.ok) return { ok: false, status: "UNREADABLE" };
    const decoded = decodeSource(read.bytes);
    if (!decoded.ok) return { ok: false, status: "UNREADABLE" };
    const file: RuleSourceFile = { path, category: "localization-doc", text: decoded.text, sha256: sha256(read.bytes), byteSize: read.bytes.length };
    extraInputs.push({ path, category: "referenced-document", sha256: file.sha256 });
    readFiles.push({ path, category: "localization-doc", gitState: "committed", sha256: file.sha256, byteSize: file.byteSize, text: decoded.text, stat: { size: read.stat.size, mtimeMs: read.stat.mtimeMs, ino: read.stat.ino } });
    return { ok: true, file };
  };
  const rules = await discoverRules(
    inv.files.filter((f) => RULE_CATEGORIES.has(f.category)).map((f) => ({ path: f.path, category: f.category, text: f.text, sha256: f.sha256, byteSize: f.byteSize })),
    readReferenced,
    limits.maxRuleReferenceDepth,
  );

  // Nuxt / vue-i18n evidence BEFORE key analysis: auto-imports and aliases depend on it (static data only).
  const manifestDeps = inv.files
    .filter((f) => f.category === "manifest")
    .map((f) => ({ path: f.path, root: f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : "", deps: manifestDependencies(f.text) }));
  const nuxt = nuxtContexts(ts, { manifests: manifestDeps, configs: inv.files.filter((f) => f.category === "framework-config").map((f) => ({ path: f.path, text: f.text })), allPaths: inv.allPaths });
  const VUE_I18N_PACKAGES = ["vue-i18n", "@nuxtjs/i18n", "@intlify/core-base"];
  const vueI18nDeclaredFor = (path: string): boolean => manifestDeps.some((m) => (m.root === "" || path.startsWith(`${m.root}/`)) && VUE_I18N_PACKAGES.some((p) => m.deps.has(p)));
  let frameworks: FrameworkReport | undefined;
  const index = buildKeyIndex(ts, {
    vueOptions: (path) => ({ nuxtAutoImports: nuxtContextFor(nuxt, path)?.autoImports.useI18n ?? false, vueI18n: vueI18nDeclaredFor(path) }),
    resolveAlias: (fromPath, spec) => resolveAlias(nuxt, fromPath, spec),
    files: inv.files,
    excludedRelevant: inv.excluded.filter((x) => x.category !== null && KEY_RELEVANT_CATEGORIES.has(x.category)).map((x) => ({ path: x.path, reason: x.reason })),
    unsupportedMechanisms: (fileImports) => {
      frameworks = detectFrameworks(
        inv.files.filter((f) => f.category === "manifest").map((f) => ({ path: f.path, text: f.text })),
        inv.files.filter((f) => f.category === "framework-config").map((f) => f.path),
        fileImports,
        inv.files.filter((f) => f.category === "template-source").map((f) => f.path),
      );
      frameworks.nuxt = nuxt;
      const imported = new Set(fileImports.flatMap((f) => f.imports.map(packageOf)).filter((p): p is string => p !== null));
      const unsupported = new Set(frameworks.mechanisms.filter((m) => m.support === "DETECTED_ONLY").map((m) => m.id));
      for (const m of MECHANISMS) if (m.support === "DETECTED_ONLY" && m.packages.some((p) => imported.has(p))) unsupported.add(m.id);
      return [...unsupported].sort();
    },
    limits,
  });
  const fw = frameworks as unknown as FrameworkReport;

  const rulesById = new Map(rules.map((r) => [r.ruleId, r]));
  const constraintsFor = (path: string | null): { ids: string[]; conflicts: string[]; rules: Array<{ ruleId: string; status: Applicability; reason: string }> } => {
    const applied: Array<{ ruleId: string; status: Applicability; reason: string }> = [];
    const enforceable: Array<{ id: string; kind: string; value: string }> = [];
    for (const r of rules) {
      const a = effectiveApplicability(r, rulesById, path);
      if (a.status === "NOT_APPLICABLE") continue;
      applied.push({ ruleId: r.ruleId, ...a });
      if (a.status === "APPLIES") for (const c of r.constraints) if (c.status === "EXPLICIT_ENFORCEABLE") enforceable.push({ id: c.constraintId, kind: c.kind, value: c.value });
    }
    const conflicts: string[] = [];
    for (const kind of new Set(enforceable.map((c) => c.kind).filter((k) => k !== "SEGMENT_COUNT"))) {
      const values = [...new Set(enforceable.filter((c) => c.kind === kind).map((c) => c.value))];
      if (values.length > 1) conflicts.push(`${kind}: ${values.join(" vs ")}`);
    }
    return { ids: enforceable.map((c) => c.id), conflicts, rules: applied };
  };
  const ruleApplicability = scope.files.map((f) => {
    const c = constraintsFor(f.path);
    return { path: f.path, rules: c.rules, enforceableConstraints: c.ids, conflicts: c.conflicts };
  });
  const inferred = inferConventions(index);
  const byCategory: Record<string, number> = {};
  for (const f of inv.files) byCategory[f.category] = (byCategory[f.category] ?? 0) + 1;
  const inputs: ProfileInput[] = [...inv.files.map((f) => ({ path: f.path, category: f.category, sha256: f.sha256 })), ...extraInputs].sort((a, b) => (a.path < b.path ? -1 : 1));
  const warnings = [...inv.warnings];
  const securityFindings = rules.reduce((n, r) => n + r.securityFindings.length, 0);
  if (securityFindings > 0) warnings.push(`${securityFindings} unsafe or instruction-like statement(s) in repository rule documents were ignored (see rules.securityFindings).`);

  const evidence: ProfileEvidence = {
    repository: { root, commonDir: scope.repository.commonDir, worktreeKind: scope.repository.worktreeKind, objectFormat: scope.repository.objectFormat },
    baseline: { headOid: inv.state.headOid, branch: inv.state.branch, detached: inv.state.branch === null },
    scope: { scopeId: scope.scopeId, rootScopeId: scope.rootScopeId, fingerprint: scope.fingerprint, eligibleFiles: scope.files.map((f) => f.path) },
    inventory: { enumerated: inv.enumerated, relevantRead: inv.files.length, byCategory, notRelevant: inv.notRelevant, excluded: inv.excluded, deletedInWorkingTree: inv.deletedInWorkingTree },
    rules,
    ruleApplicability,
    repositoryWideConstraints: constraintsFor(null).ids,
    frameworks: fw,
    localization: {
      mechanismsUsed: index.mechanismsUsed,
      helperBindings: index.helperBindings,
      separators: index.separators,
      configs: index.configs.slice(0, 50),
      heuristicGroups: index.heuristicGroups.slice(0, 50),
      runtimeMessages: { count: index.coverage.counts.runtimeMessageLoaders, loaders: index.runtimeLoaders.slice(0, 50) },
    },
    inferred,
    conventionConflicts: explicitVsInferred(rules, inferred),
    coverage: index.coverage,
    indexDigest: computeIndexDigest(index),
    warnings,
    inputs,
  };
  return { evidence, internals: { index, statusRawSha256: inv.status.rawSha256, stats: readFiles.map((f) => ({ path: f.path, stat: f.stat })) }, readFiles };
}

/** Collects profile evidence and verifies the repository did not change while it was read (at most `attempts` collections). */
export async function collectProfile(git: GitRunner, scope: ScopeSnapshot, excludedDirectories: readonly string[], limits: IntelLimits, attempts = 2): Promise<DiscoveryOutcome> {
  let last = "";
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const r = await collectOnce(git, scope, excludedDirectories, limits);
      const problems = await freshnessProblems(git, r.evidence, r.internals);
      if (problems.length === 0) return { kind: "ok", evidence: r.evidence, internals: r.internals };
      last = problems.slice(0, 5).map((p) => p.code + (p.paths ? ` (${p.paths.slice(0, 3).join(", ")})` : "")).join("; ");
    } catch (error) {
      if (error instanceof DiscoveryBlocked) {
        if (error.code === "INCONSISTENT_STATE" && attempt < attempts) {
          last = error.message;
          continue;
        }
        return { kind: "blocked", code: error.code, message: error.message };
      }
      throw error;
    }
  }
  return { kind: "blocked", code: "INCONSISTENT_STATE", message: `Repository changed during discovery (${last}). Retry when it is stable.` };
}

export interface FreshnessReason {
  code: "HEAD_CHANGED" | "BRANCH_CHANGED" | "GIT_STATUS_CHANGED" | "RELEVANT_FILE_CHANGED" | "RELEVANT_FILE_ADDED" | "RELEVANT_FILE_REMOVED" | "EXCLUSIONS_CHANGED" | "INTEGRITY_FAILURE" | "REPOSITORY_IDENTITY_CHANGED" | "ASSOCIATED_SCOPE_STALE" | "ASSOCIATED_SCOPE_UNAVAILABLE" | "PREVIOUSLY_INVALIDATED" | "DISCOVERY_FAILED";
  detail: string;
  paths?: string[];
}

/**
 * CHEAP check (used before every key check): HEAD, branch, raw Git status, and size/mtime/inode of every input file.
 * Limits: a content change that preserves size, mtime and inode is not detected here; the full validation
 * (localization_validate_repository_profile) re-hashes every input and re-enumerates the inventory.
 */
export async function freshnessProblems(git: GitRunner, e: Pick<ProfileEvidence, "repository" | "baseline">, internals: Pick<ProfileInternals, "statusRawSha256" | "stats">): Promise<FreshnessReason[]> {
  const state = await readRepoState(git, e.repository.root);
  const reasons: FreshnessReason[] = [];
  if (state.headOid !== e.baseline.headOid) reasons.push({ code: "HEAD_CHANGED", detail: `${e.baseline.headOid} → ${String(state.headOid)}` });
  if (state.branch !== e.baseline.branch) reasons.push({ code: "BRANCH_CHANGED", detail: `${String(e.baseline.branch)} → ${String(state.branch)}` });
  const status = await readStatus(git, e.repository.root, state.hardening, state.headOid ?? "");
  if (status.rawSha256 !== internals.statusRawSha256) reasons.push({ code: "GIT_STATUS_CHANGED", detail: "staged/unstaged/untracked state differs (e.g. a file was added, removed or first modified)" });
  const changed = await statUnchanged(e.repository.root, internals.stats);
  if (changed.length > 0) reasons.push({ code: "RELEVANT_FILE_CHANGED", detail: `${changed.length} input file(s) changed (size/mtime/inode)`, paths: changed.slice(0, 50) });
  return reasons;
}

/** FULL comparison of a stored profile with freshly collected evidence (re-enumeration + content hashes). Pure. */
export function compareProfiles(stored: RepositoryProfile, fresh: ProfileEvidence): FreshnessReason[] {
  const reasons: FreshnessReason[] = [];
  if (computeProfileFingerprint(stored) !== stored.fingerprint) reasons.push({ code: "INTEGRITY_FAILURE", detail: "stored profile does not match its fingerprint" });
  if (fresh.repository.root !== stored.repository.root || fresh.repository.commonDir !== stored.repository.commonDir) reasons.push({ code: "REPOSITORY_IDENTITY_CHANGED", detail: "canonical repository identity differs" });
  if (fresh.baseline.headOid !== stored.baseline.headOid) reasons.push({ code: "HEAD_CHANGED", detail: `${stored.baseline.headOid} → ${fresh.baseline.headOid}` });
  if (fresh.baseline.branch !== stored.baseline.branch) reasons.push({ code: "BRANCH_CHANGED", detail: `${String(stored.baseline.branch)} → ${String(fresh.baseline.branch)}` });
  const before = new Map(stored.inputs.map((i) => [i.path, i]));
  const after = new Map(fresh.inputs.map((i) => [i.path, i]));
  const added = [...after.keys()].filter((p) => !before.has(p));
  const removed = [...before.keys()].filter((p) => !after.has(p));
  const changed = [...after.entries()].filter(([p, i]) => before.has(p) && before.get(p)?.sha256 !== i.sha256).map(([p]) => p);
  if (added.length) reasons.push({ code: "RELEVANT_FILE_ADDED", detail: `${added.length} relevant file(s) appeared`, paths: added.slice(0, 50) });
  if (removed.length) reasons.push({ code: "RELEVANT_FILE_REMOVED", detail: `${removed.length} relevant file(s) disappeared or are no longer readable`, paths: removed.slice(0, 50) });
  if (changed.length) reasons.push({ code: "RELEVANT_FILE_CHANGED", detail: `${changed.length} relevant file(s) changed content`, paths: changed.slice(0, 50) });
  const ex = (x: DiscoveryExclusion[]): string => canonicalJson(x.map((e) => [e.path, e.reason]));
  if (ex(fresh.inventory.excluded) !== ex(stored.inventory.excluded)) reasons.push({ code: "EXCLUSIONS_CHANGED", detail: "the set of excluded files changed" });
  return reasons;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
  }
  return value;
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export type ProfileLookup = { ok: true; profile: RepositoryProfile; internals: ProfileInternals } | { ok: false; reason: "UNKNOWN_PROFILE" | "EXPIRED" | "MALFORMED_ID" };

export function createProfileStore(options: { maxProfiles: number; ttlMs: number; now?: () => number }) {
  const now = options.now ?? Date.now;
  const profiles = new Map<string, { profile: RepositoryProfile; internals: ProfileInternals }>();
  const expired = new Set<string>();
  const invalidated = new Map<string, { at: string; reasons: FreshnessReason[] }>();
  const remember = (id: string): void => {
    expired.add(id);
    if (expired.size > 256) expired.delete(expired.values().next().value as string);
  };
  const prune = (): void => {
    const t = now();
    for (const [id, p] of profiles) {
      if (Date.parse(p.profile.expiresAt) <= t) {
        profiles.delete(id);
        remember(id);
      }
    }
    while (profiles.size > options.maxProfiles) {
      const oldest = profiles.keys().next().value as string;
      profiles.delete(oldest);
      remember(oldest);
    }
  };
  return {
    create(evidence: ProfileEvidence, internals: ProfileInternals): RepositoryProfile {
      const t = now();
      const base = { ...structuredClone(evidence), schemaVersion: PROFILE_SCHEMA_VERSION as typeof PROFILE_SCHEMA_VERSION };
      const profile: RepositoryProfile = deepFreeze({
        ...base,
        profileId: randomUUID(),
        createdAt: new Date(t).toISOString(),
        expiresAt: new Date(t + options.ttlMs).toISOString(),
        fingerprint: computeProfileFingerprint(base),
      });
      profiles.set(profile.profileId, { profile, internals });
      prune();
      return profile;
    },
    lookup(id: string): ProfileLookup {
      if (!ID.test(id)) return { ok: false, reason: "MALFORMED_ID" };
      prune();
      const p = profiles.get(id);
      if (p) return { ok: true, ...p };
      return { ok: false, reason: expired.has(id) ? "EXPIRED" : "UNKNOWN_PROFILE" };
    },
    /** Sticky: a profile observed stale never becomes valid again (a new discovery creates a new profile). */
    invalidate(profileId: string, reasons: FreshnessReason[]): void {
      if (!invalidated.has(profileId)) invalidated.set(profileId, { at: new Date(now()).toISOString(), reasons: structuredClone(reasons) });
      if (invalidated.size > 1024) invalidated.delete(invalidated.keys().next().value as string);
    },
    invalidation(profileId: string): { at: string; reasons: FreshnessReason[] } | null {
      return invalidated.get(profileId) ?? null;
    },
    size(): number {
      prune();
      return profiles.size;
    },
  };
}

export type ProfileStore = ReturnType<typeof createProfileStore>;
