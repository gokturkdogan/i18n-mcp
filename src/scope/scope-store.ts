import { randomUUID } from "node:crypto";
import type { ScopeEvidence, ScopeExclusion, ScopeFile } from "./scope-engine.js";
import { sha256 } from "./source-text.js";

/**
 * Server-owned, immutable Git scope snapshots (GIT_SCOPE_POLICY §9).
 *
 * scopeId     — random, server-generated identity of ONE snapshot object.
 * fingerprint — deterministic SHA-256 over the canonical JSON of the scope
 *               evidence (no IDs, no timestamps): identical evidence ⇒
 *               identical fingerprint. Protects scope identity only; it is not
 *               the payload plans execution-plan hash.
 *
 * Snapshots are deep-frozen, held in bounded memory, expire after a TTL and
 * are never updated: a changed repository requires a NEW scan.
 */

export const SCOPE_SCHEMA_VERSION = 1;

export interface ScopeSnapshot extends ScopeEvidence {
  schemaVersion: typeof SCOPE_SCHEMA_VERSION;
  scopeId: string;
  rootScopeId: string;
  parentScopeId: string | null;
  createdAt: string;
  expiresAt: string;
  narrowing: { parentFingerprint: string; removedPaths: string[] } | null;
  fingerprint: string;
}

/** Canonical JSON: object keys sorted recursively, no insignificant whitespace. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function computeFingerprint(s: Pick<ScopeSnapshot, "schemaVersion" | "repository" | "baseline" | "indexIdentity" | "inventory" | "files" | "excluded" | "narrowing">): string {
  return sha256(
    canonicalJson({
      schemaVersion: s.schemaVersion,
      repository: s.repository,
      baseline: s.baseline,
      indexIdentity: s.indexIdentity,
      inventory: s.inventory,
      files: s.files,
      excluded: s.excluded,
      narrowing: s.narrowing,
    }),
  );
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
  }
  return value;
}

export type ScopeLookup = { ok: true; scope: ScopeSnapshot } | { ok: false; reason: "UNKNOWN_SCOPE" | "EXPIRED" | "MALFORMED_ID" };

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function createScopeStore(options: { maxScopes: number; ttlMs: number; now?: () => number }) {
  const now = options.now ?? Date.now;
  const scopes = new Map<string, ScopeSnapshot>();
  const expiredIds = new Set<string>();
  /** Sticky invalidation per scope family (rootScopeId): once observed invalid, never valid again. */
  const invalidated = new Map<string, { at: string; reasons: ValidationReason[] }>();

  function rememberExpired(id: string): void {
    expiredIds.add(id);
    if (expiredIds.size > 256) expiredIds.delete(expiredIds.values().next().value as string);
  }

  function prune(): void {
    const t = now();
    for (const [id, s] of scopes) {
      if (Date.parse(s.expiresAt) <= t) {
        scopes.delete(id);
        rememberExpired(id);
      }
    }
    while (scopes.size > options.maxScopes) {
      const oldest = scopes.keys().next().value as string;
      scopes.delete(oldest);
      rememberExpired(oldest);
    }
  }

  function store(base: Omit<ScopeSnapshot, "fingerprint" | "scopeId" | "createdAt" | "expiresAt" | "rootScopeId"> & { rootScopeId?: string }): ScopeSnapshot {
    const t = now();
    const scopeId = randomUUID();
    const withMeta = {
      ...base,
      scopeId,
      rootScopeId: base.rootScopeId ?? scopeId,
      createdAt: new Date(t).toISOString(),
      expiresAt: new Date(t + options.ttlMs).toISOString(),
    };
    const snapshot: ScopeSnapshot = deepFreeze({ ...withMeta, fingerprint: computeFingerprint(withMeta) });
    scopes.set(scopeId, snapshot);
    prune();
    return snapshot;
  }

  return {
    create(evidence: ScopeEvidence): ScopeSnapshot {
      return store({ ...structuredClone(evidence), schemaVersion: SCOPE_SCHEMA_VERSION, parentScopeId: null, narrowing: null });
    },
    /** Child scope containing only `keepPaths` (all must already be eligible in the parent). */
    narrow(parent: ScopeSnapshot, keepPaths: ReadonlySet<string>): ScopeSnapshot {
      const files: ScopeFile[] = parent.files.filter((f) => keepPaths.has(f.path)).map((f) => structuredClone(f));
      const removed = parent.files.filter((f) => !keepPaths.has(f.path));
      const excluded: ScopeExclusion[] = [
        ...parent.excluded.map((e) => structuredClone(e)),
        ...removed.map((f) => ({ path: f.path, baselinePath: f.baselinePath, classification: f.classification, reason: "NARROWED_OUT" as const })),
      ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.reason < b.reason ? -1 : 1));
      return store({
        schemaVersion: SCOPE_SCHEMA_VERSION,
        repository: structuredClone(parent.repository),
        baseline: structuredClone(parent.baseline),
        indexIdentity: parent.indexIdentity,
        inventory: structuredClone(parent.inventory),
        files,
        excluded,
        warnings: [...parent.warnings],
        parentScopeId: parent.scopeId,
        rootScopeId: parent.rootScopeId,
        narrowing: { parentFingerprint: parent.fingerprint, removedPaths: removed.map((f) => f.path).sort() },
      });
    },
    lookup(id: string): ScopeLookup {
      if (!ID.test(id)) return { ok: false, reason: "MALFORMED_ID" };
      prune();
      const s = scopes.get(id);
      if (s) return { ok: true, scope: s };
      return { ok: false, reason: expiredIds.has(id) ? "EXPIRED" : "UNKNOWN_SCOPE" };
    },
    size(): number {
      prune();
      return scopes.size;
    },
    /** Marks the whole family of `scope` (root + narrowed descendants) as permanently invalid. */
    invalidate(scope: ScopeSnapshot, reasons: ValidationReason[]): void {
      if (!invalidated.has(scope.rootScopeId)) invalidated.set(scope.rootScopeId, { at: new Date(now()).toISOString(), reasons: structuredClone(reasons) });
      if (invalidated.size > 1024) invalidated.delete(invalidated.keys().next().value as string);
    },
    invalidation(scope: Pick<ScopeSnapshot, "rootScopeId">): { at: string; reasons: ValidationReason[] } | null {
      return invalidated.get(scope.rootScopeId) ?? null;
    },
  };
}

export type ScopeStore = ReturnType<typeof createScopeStore>;

export type ValidationStatus = "VALID" | "STALE" | "EXPIRED" | "UNKNOWN_SCOPE" | "REPOSITORY_UNAVAILABLE" | "UNSAFE_REPOSITORY_STATE" | "VALIDATION_FAILED";

export interface ValidationReason {
  code:
    | "REPOSITORY_IDENTITY_CHANGED"
    | "HEAD_CHANGED"
    | "BRANCH_CHANGED"
    | "INDEX_CHANGED"
    | "INVENTORY_CHANGED"
    | "FILE_CONTENT_CHANGED"
    | "FILE_NO_LONGER_ELIGIBLE"
    | "INTEGRITY_FAILURE"
    | "UNSAFE_STATE"
    | "SCAN_FAILED"
    | "PREVIOUSLY_INVALIDATED";
  detail: string;
  paths?: string[];
}

/** Compares a stored snapshot with freshly collected evidence. Pure function. */
export function compareWithFresh(scope: ScopeSnapshot, fresh: ScopeEvidence): ValidationReason[] {
  const reasons: ValidationReason[] = [];
  if (computeFingerprint(scope) !== scope.fingerprint) reasons.push({ code: "INTEGRITY_FAILURE", detail: "stored snapshot does not match its fingerprint" });
  if (fresh.repository.root !== scope.repository.root || fresh.repository.commonDir !== scope.repository.commonDir) {
    reasons.push({ code: "REPOSITORY_IDENTITY_CHANGED", detail: "canonical repository identity differs" });
  }
  if (fresh.baseline.headOid !== scope.baseline.headOid) reasons.push({ code: "HEAD_CHANGED", detail: `${scope.baseline.headOid} → ${fresh.baseline.headOid}` });
  if (fresh.baseline.branch !== scope.baseline.branch) reasons.push({ code: "BRANCH_CHANGED", detail: `${String(scope.baseline.branch)} → ${String(fresh.baseline.branch)}` });
  if (fresh.indexIdentity !== scope.indexIdentity) reasons.push({ code: "INDEX_CHANGED", detail: "staged state differs" });
  const key = (e: { path: string; classification: string }): string => `${e.path}\u0000${e.classification}`;
  const before = new Set(scope.inventory.map(key));
  const after = new Set(fresh.inventory.map(key));
  const added = [...after].filter((k) => !before.has(k)).map((k) => k.split("\u0000")[0] as string);
  const removed = [...before].filter((k) => !after.has(k)).map((k) => k.split("\u0000")[0] as string);
  if (added.length || removed.length) {
    reasons.push({ code: "INVENTORY_CHANGED", detail: `${added.length} path(s) new or reclassified, ${removed.length} path(s) gone or reclassified`, paths: [...new Set([...added, ...removed])].sort() });
  }
  const freshFiles = new Map(fresh.files.map((f) => [f.path, f]));
  const changed: string[] = [];
  const gone: string[] = [];
  for (const f of scope.files) {
    const now = freshFiles.get(f.path);
    if (!now) gone.push(f.path);
    else if (now.current.sha256 !== f.current.sha256) changed.push(f.path);
  }
  if (changed.length) reasons.push({ code: "FILE_CONTENT_CHANGED", detail: `${changed.length} scope file(s) changed`, paths: changed });
  if (gone.length) reasons.push({ code: "FILE_NO_LONGER_ELIGIBLE", detail: `${gone.length} scope file(s) missing or excluded`, paths: gone });
  return reasons;
}
