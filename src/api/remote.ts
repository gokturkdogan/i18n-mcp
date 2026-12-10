/**
 * Remote key verification dimension. Remote existence is never looked up (the API upserts; owner decision): every
 * key × tenant/store is reported as NOT_CHECKED. Repository-local key protection still applies.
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

export function notChecked(keys: readonly string[], targets: readonly RemoteTarget[]): RemoteVerification {
  return {
    status: "NOT_CHECKED",
    provenance: "NONE",
    results: keys.flatMap((key) => targets.map((t) => ({ key, tenantId: t.tenantId, storeId: t.storeId, state: "NOT_CHECKED" as const }))),
    conflicts: [],
    note: "Remote key existence is not checked and not required: bulkupsert upserts. Repository-local key protection still applies.",
  };
}
