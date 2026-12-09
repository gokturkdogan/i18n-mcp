/**
 * Remote key verification interface (PHASE 06, API_CONTRACT.md §8). Only the interface and the "not configured"
 * implementation exist in production code: no lookup endpoint is known (BLK-002) and none is invented. Synthetic
 * implementations live in tests. A verification result alone never authorizes an upsert (create-only is BLK-001).
 */

export interface RemoteTarget {
  tenantId: number;
  storeId: number;
}

export type RemoteKeyState = "ABSENT" | "EXISTS" | "UNKNOWN";

export interface RemoteVerification {
  status: "NOT_CHECKED" | "VERIFIED_ABSENT" | "EXISTS" | "UNKNOWN";
  provenance: "NONE" | "SYNTHETIC_TEST" | "ESTABLISHED_CONTRACT";
  /** One row per key × selected tenant/store (plus broader scopes if a real contract defines them). */
  results: Array<{ key: string; tenantId: number; storeId: number; state: RemoteKeyState | "NOT_CHECKED" }>;
  /** Keys that exist remotely: they must get a NEW compliant key proposal (never reused or updated). */
  conflicts: string[];
  note: string;
}

export interface RemoteKeyVerifier {
  readonly provenance: RemoteVerification["provenance"];
  lookup(keys: readonly string[], targets: readonly RemoteTarget[]): Promise<Array<{ key: string; tenantId: number; storeId: number; state: RemoteKeyState }>>;
}

export function notChecked(keys: readonly string[], targets: readonly RemoteTarget[]): RemoteVerification {
  return {
    status: "NOT_CHECKED",
    provenance: "NONE",
    results: keys.flatMap((key) => targets.map((t) => ({ key, tenantId: t.tenantId, storeId: t.storeId, state: "NOT_CHECKED" as const }))),
    conflicts: [],
    note: "Remote key existence is not checked and not required: bulkupsert upserts (owner decision; supersedes BLK-002 lookup). Repository-local key protection still applies.",
  };
}

/** Runs a verifier over every key × target. Any unknown row makes the whole result UNKNOWN; any existing key is a conflict. */
export async function verifyRemoteKeys(verifier: RemoteKeyVerifier | null, keys: readonly string[], targets: readonly RemoteTarget[]): Promise<RemoteVerification> {
  if (!verifier) return notChecked(keys, targets);
  const rows = await verifier.lookup(keys, targets);
  const expected = new Set(keys.flatMap((k) => targets.map((t) => `${k}\u0000${t.tenantId}\u0000${t.storeId}`)));
  const seen = new Set(rows.map((r) => `${r.key}\u0000${r.tenantId}\u0000${r.storeId}`));
  const complete = [...expected].every((x) => seen.has(x));
  const conflicts = [...new Set(rows.filter((r) => r.state === "EXISTS").map((r) => r.key))];
  const status: RemoteVerification["status"] = conflicts.length ? "EXISTS" : !complete || rows.some((r) => r.state === "UNKNOWN") ? "UNKNOWN" : "VERIFIED_ABSENT";
  return {
    status,
    provenance: verifier.provenance,
    results: rows.map((r) => ({ ...r })),
    conflicts,
    note:
      status === "EXISTS"
        ? "Some keys already exist remotely: propose NEW compliant keys for them; existing records are never reused or updated, even for identical values."
        : status === "VERIFIED_ABSENT"
          ? "No key exists in the checked scopes at lookup time. This does NOT authorize an upsert: another client may create the key before execution; an atomic create-only guarantee is required (BLK-001)."
          : "Remote existence could not be established for every key and tenant/store.",
  };
}
