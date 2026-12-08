import { randomUUID } from "node:crypto";
import type { KeyIndex } from "../intel/key-index.js";
import { canonicalJson } from "../scope/scope-store.js";
import { sha256 } from "../scope/source-text.js";
import { DRAFT_SCHEMA_VERSION, NOT_MEANING, type DraftEntry, type DraftEvidence, type DraftRevision, type EntryStatus } from "./model.js";
import { draftStatusOf, emptyEntry, type ReservationHolder, type ValidationOutput } from "./validate.js";

/**
 * In-memory, bounded store of translation drafts and same-session key reservations (PHASE 05).
 * One authoritative current revision per draft; every revision is deep-frozen. All mutations are
 * synchronous (atomic within this process). Invalidation is sticky and releases the draft's
 * reservations. Reservations protect only against other drafts of THIS MCP process; they are not
 * remote API reservations.
 */

export interface DraftInternals {
  baselineIndex: KeyIndex | null;
}

export interface DraftReason2 {
  code: string;
  detail: string;
  paths?: string[];
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
  }
  return value;
}

/** ID-free, timestamp-free content identity of a revision. */
export function computeDraftFingerprint(d: Omit<DraftRevision, "fingerprint" | "draftId" | "createdAt" | "expiresAt">): string {
  return sha256(
    Buffer.from(
      canonicalJson({
        schemaVersion: d.schemaVersion,
        revision: d.revision,
        parentFingerprint: d.parentFingerprint,
        repository: d.repository,
        baseline: d.baseline,
        extraction: { fingerprint: d.extraction.fingerprint, coverage: d.extraction.coverage, consumptionMode: d.extraction.consumptionMode, outcome: d.extraction.outcome },
        scope: { fingerprint: d.scope.fingerprint },
        profile: { inputsDigest: d.profile.inputsDigest },
        candidates: d.candidates.map((c) => ({ ...c, candidateId: c.candidateFingerprint })),
        entries: d.entries.map((e) => ({ ...e, candidateId: d.candidates.find((c) => c.candidateId === e.candidateId)?.candidateFingerprint ?? e.candidateId })),
        rules: d.rules,
        conventions: d.conventions,
        keyIndex: d.keyIndex,
        baselineKeyEvidence: d.baselineKeyEvidence,
        restrictions: d.restrictions,
        status: d.status,
      }),
      "utf8",
    ),
  );
}

function countsOf(entries: readonly DraftEntry[]): DraftRevision["counts"] {
  const c: Record<EntryStatus, number> = { AWAITING_PROPOSAL: 0, LOCALLY_VALIDATED: 0, REJECTED: 0, UNRESOLVED: 0 };
  for (const e of entries) c[e.status] += 1;
  return { ...c, candidates: entries.length };
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export type DraftLookup = { ok: true; draft: DraftRevision } | { ok: false; reason: "UNKNOWN_DRAFT" | "EXPIRED" | "MALFORMED_ID" };

export function createDraftStore(options: { maxDrafts: number; ttlMs: number; maxReservations: number; now?: () => number }) {
  const now = options.now ?? Date.now;
  const drafts = new Map<string, DraftRevision>();
  /** Server-internal evidence per draft (never returned): key index of HEAD versions of changed files. */
  const internals = new Map<string, DraftInternals>();
  const expired = new Set<string>();
  const invalidated = new Map<string, { at: string; reasons: DraftReason2[] }>();
  /** repoKey \0 foldedKey → holder */
  const reservations = new Map<string, { draftId: string; candidateId: string; key: string }>();
  const repoKey = (d: Pick<DraftRevision, "repository">): string => `${d.repository.root}\u0000${d.repository.commonDir}`;
  const releaseAll = (draftId: string): void => {
    internals.delete(draftId);
    for (const [k, v] of reservations) if (v.draftId === draftId) reservations.delete(k);
  };
  const remember = (id: string): void => {
    expired.add(id);
    if (expired.size > 256) expired.delete(expired.values().next().value as string);
  };
  const prune = (): void => {
    const t = now();
    for (const [id, d] of drafts) {
      if (Date.parse(d.expiresAt) <= t) {
        drafts.delete(id);
        releaseAll(id);
        remember(id);
      }
    }
    while (drafts.size > options.maxDrafts) {
      const oldest = drafts.keys().next().value as string;
      drafts.delete(oldest);
      releaseAll(oldest);
      remember(oldest);
    }
  };
  const finalize = (base: Omit<DraftRevision, "fingerprint" | "status" | "counts">): DraftRevision => {
    const status = draftStatusOf(base.entries);
    const withStatus = { ...base, status, counts: countsOf(base.entries) };
    return deepFreeze({ ...withStatus, fingerprint: computeDraftFingerprint(withStatus) });
  };
  return {
    create(evidence: DraftEvidence, inner: DraftInternals): DraftRevision {
      const t = now();
      const draftId = randomUUID();
      const d = finalize({
        ...structuredClone(evidence),
        schemaVersion: DRAFT_SCHEMA_VERSION,
        draftId,
        revision: 1,
        parentFingerprint: null,
        createdAt: new Date(t).toISOString(),
        expiresAt: new Date(t + options.ttlMs).toISOString(),
        entries: evidence.candidates.map((c) => emptyEntry(c.candidateId)),
        remote: { status: "NOT_CHECKED", messageSources: { ...evidence.keyIndex.messageSources }, note: "Remote key existence is never checked in PHASE 05; it is a PHASE 06 verification responsibility (BLK-001/BLK-002)." },
        notMeaning: [...NOT_MEANING],
      });
      drafts.set(draftId, d);
      internals.set(draftId, inner);
      prune();
      return d;
    },
    lookup(id: string): DraftLookup {
      if (!ID.test(id)) return { ok: false, reason: "MALFORMED_ID" };
      prune();
      const d = drafts.get(id);
      if (d) return { ok: true, draft: d };
      return { ok: false, reason: expired.has(id) ? "EXPIRED" : "UNKNOWN_DRAFT" };
    },
    internals(draftId: string): DraftInternals | null {
      return internals.get(draftId) ?? null;
    },
    /** Reservation holder of a folded key in the draft's repository (null when free). */
    holderOf(d: Pick<DraftRevision, "repository">, folded: string): ReservationHolder {
      const h = reservations.get(`${repoKey(d)}\u0000${folded}`);
      return h ? { draftId: h.draftId, candidateId: h.candidateId } : null;
    },
    freeCapacity(): number {
      return Math.max(0, options.maxReservations - reservations.size);
    },
    /** Reservations currently held by a draft (for validation). */
    heldBy(draftId: string): Array<{ key: string; candidateId: string }> {
      return [...reservations.values()].filter((v) => v.draftId === draftId).map((v) => ({ key: v.key, candidateId: v.candidateId }));
    },
    /**
     * Atomic revision commit: the caller computed `out` synchronously from the CURRENT revision. Fails (null) when the
     * revision moved on or the draft was invalidated; otherwise releases/acquires reservations and stores the new revision.
     */
    commit(current: DraftRevision, out: ValidationOutput): DraftRevision | null {
      const live = drafts.get(current.draftId);
      if (!live || live !== current || invalidated.has(current.draftId)) return null;
      const rk = repoKey(current);
      for (const folded of out.release) {
        const k = `${rk}\u0000${folded}`;
        if (reservations.get(k)?.draftId === current.draftId) reservations.delete(k);
      }
      for (const r of out.reserve) {
        const k = `${rk}\u0000${r.folded}`;
        const h = reservations.get(k);
        if (h && !(h.draftId === current.draftId && h.candidateId === r.candidateId)) throw new Error("reservation invariant violated");
        reservations.set(k, { draftId: current.draftId, candidateId: r.candidateId, key: r.key });
      }
      const { fingerprint, status, counts, ...rest } = current;
      void status;
      void counts;
      const next = finalize({ ...structuredClone(rest), revision: current.revision + 1, parentFingerprint: fingerprint, entries: structuredClone(out.entries) });
      drafts.set(current.draftId, next);
      return next;
    },
    /** Sticky: an invalidated draft never becomes valid again; its reservations are released. */
    invalidate(draftId: string, reasons: DraftReason2[]): void {
      if (!invalidated.has(draftId)) invalidated.set(draftId, { at: new Date(now()).toISOString(), reasons: structuredClone(reasons) });
      if (invalidated.size > 1024) invalidated.delete(invalidated.keys().next().value as string);
      releaseAll(draftId);
    },
    invalidation(draftId: string): { at: string; reasons: DraftReason2[] } | null {
      return invalidated.get(draftId) ?? null;
    },
    size(): number {
      prune();
      return drafts.size;
    },
    reservationCount(): number {
      prune();
      return reservations.size;
    },
  };
}

export type DraftStore = ReturnType<typeof createDraftStore>;
