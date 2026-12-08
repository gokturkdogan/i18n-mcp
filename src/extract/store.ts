import { randomUUID } from "node:crypto";
import { canonicalJson } from "../scope/scope-store.js";
import { sha256 } from "../scope/source-text.js";
import { EXTRACTION_SCHEMA_VERSION, type Candidate, type ExtractionEvidence } from "./engine.js";

/**
 * Server-owned, immutable extraction snapshots (EXTRACTION_POLICY §9).
 *
 * extractionId — random correlation handle for ONE snapshot (never authorization).
 * candidateId  — random per candidate, assigned at creation and kept by narrowed children.
 * fingerprint  — SHA-256 of the canonical evidence without IDs and timestamps
 *                (candidate fingerprints included): identical evidence ⇒ identical fingerprint.
 * Deep-frozen, bounded, expiring; staleness is sticky per family (root + narrowed children).
 */

export interface ExtractionSnapshot extends ExtractionEvidence {
  schemaVersion: typeof EXTRACTION_SCHEMA_VERSION;
  extractionId: string;
  rootExtractionId: string;
  parentExtractionId: string | null;
  narrowing: { parentFingerprint: string; removedCandidateIds: string[] } | null;
  createdAt: string;
  expiresAt: string;
  fingerprint: string;
}

export interface ExtractionReason {
  code: string;
  detail: string;
  paths?: string[];
}

export function computeExtractionFingerprint(s: ExtractionEvidence & { schemaVersion: number; narrowing: ExtractionSnapshot["narrowing"] }): string {
  const { schemaVersion, repository, baseline, adapters, files, exclusions, exclusionsTruncated, counts, coverage, inputs, warnings, narrowing, consumption, outcome, vue } = s;
  // Random IDs (scope, profile) are correlation handles, not evidence: only ID-free identities enter the fingerprint.
  const scope = { fingerprint: s.scope.fingerprint };
  const profile = { inputsDigest: s.profile.inputsDigest };
  // Candidate IDs are random handles: excluded so identical evidence yields an identical fingerprint.
  const candidates = s.candidates.map((c) => Object.fromEntries(Object.entries(c).filter(([k]) => k !== "candidateId")));
  const parentFingerprint = narrowing ? narrowing.parentFingerprint : null;
  return sha256(canonicalJson({ schemaVersion, repository, baseline, scope, profile, adapters, files, candidates, exclusions, exclusionsTruncated, counts, coverage, inputs, warnings, consumption, outcome, vue, parentFingerprint, removedCount: narrowing?.removedCandidateIds.length ?? 0 }));
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
  }
  return value;
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export type ExtractionLookup = { ok: true; extraction: ExtractionSnapshot } | { ok: false; reason: "UNKNOWN_EXTRACTION" | "EXPIRED" | "MALFORMED_ID" };

export function createExtractionStore(options: { maxExtractions: number; ttlMs: number; now?: () => number }) {
  const now = options.now ?? Date.now;
  const items = new Map<string, ExtractionSnapshot>();
  const expired = new Set<string>();
  const invalidated = new Map<string, { at: string; reasons: ExtractionReason[] }>();
  const remember = (id: string): void => {
    expired.add(id);
    if (expired.size > 256) expired.delete(expired.values().next().value as string);
  };
  const prune = (): void => {
    const t = now();
    for (const [id, e] of items) {
      if (Date.parse(e.expiresAt) <= t) {
        items.delete(id);
        remember(id);
      }
    }
    while (items.size > options.maxExtractions) {
      const oldest = items.keys().next().value as string;
      items.delete(oldest);
      remember(oldest);
    }
  };
  const store = (evidence: ExtractionEvidence, parent: ExtractionSnapshot | null, narrowing: ExtractionSnapshot["narrowing"]): ExtractionSnapshot => {
    const t = now();
    const extractionId = randomUUID();
    const base = { ...structuredClone(evidence), schemaVersion: EXTRACTION_SCHEMA_VERSION as typeof EXTRACTION_SCHEMA_VERSION, narrowing };
    const snapshot: ExtractionSnapshot = deepFreeze({
      ...base,
      extractionId,
      rootExtractionId: parent ? parent.rootExtractionId : extractionId,
      parentExtractionId: parent ? parent.extractionId : null,
      createdAt: new Date(t).toISOString(),
      expiresAt: new Date(t + options.ttlMs).toISOString(),
      fingerprint: computeExtractionFingerprint(base),
    });
    items.set(extractionId, snapshot);
    prune();
    return snapshot;
  };
  return {
    create(evidence: ExtractionEvidence): ExtractionSnapshot {
      const withIds = { ...evidence, candidates: evidence.candidates.map((c) => ({ ...c, candidateId: `c-${randomUUID().replace(/-/g, "").slice(0, 16)}` })) };
      return store(withIds, null, null);
    },
    /** Child containing only `keep` (all must be candidates of the parent); identities and ranges preserved. */
    narrow(parent: ExtractionSnapshot, keep: ReadonlySet<string>): ExtractionSnapshot {
      const candidates: Candidate[] = parent.candidates.filter((c) => keep.has(c.candidateId)).map((c) => structuredClone(c));
      const removed = parent.candidates.filter((c) => !keep.has(c.candidateId)).map((c) => c.candidateId).sort();
      const evidence: ExtractionEvidence = { ...structuredClone(parent), candidates, counts: { ...parent.counts, candidates: candidates.length, narrowedOut: removed.length } };
      return store(evidence, parent, { parentFingerprint: parent.fingerprint, removedCandidateIds: removed });
    },
    lookup(id: string): ExtractionLookup {
      if (!ID.test(id)) return { ok: false, reason: "MALFORMED_ID" };
      prune();
      const e = items.get(id);
      if (e) return { ok: true, extraction: e };
      return { ok: false, reason: expired.has(id) ? "EXPIRED" : "UNKNOWN_EXTRACTION" };
    },
    invalidate(e: Pick<ExtractionSnapshot, "rootExtractionId">, reasons: ExtractionReason[]): void {
      if (!invalidated.has(e.rootExtractionId)) invalidated.set(e.rootExtractionId, { at: new Date(now()).toISOString(), reasons: structuredClone(reasons) });
      if (invalidated.size > 1024) invalidated.delete(invalidated.keys().next().value as string);
    },
    invalidation(e: Pick<ExtractionSnapshot, "rootExtractionId">): { at: string; reasons: ExtractionReason[] } | null {
      return invalidated.get(e.rootExtractionId) ?? null;
    },
    size(): number {
      prune();
      return items.size;
    },
  };
}

export type ExtractionStore = ReturnType<typeof createExtractionStore>;
