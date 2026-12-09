import { z } from "zod";
import { canonicalJson } from "../scope/scope-store.js";
import { sha256 } from "../scope/source-text.js";
import { OPERATION_STATES } from "./model.js";

/**
 * Recovery manifest (PHASE 09 §13) — minimal, strict, bounded, checksummed.
 *
 * Contains identities, hashes, relative paths and outcome summaries only: no localization values, no JSON body, no
 * source contents, no environment, no credentials. It is NEVER an authorization and its paths are never executed or
 * used outside the path guard. Durable storage is NOT enabled in production: the running server keeps serialized
 * manifests in memory (lost on restart). PHASE 10 adds the owner-local state-directory foundation (`state-dir.ts`,
 * OD-016 accepted for synthetic testing only) with the same codec; no production module imports it until the owner
 * authorizes persistence of company operation metadata (BLK-009). The `ManifestStore` interface lets tests exercise
 * restarts (interrupted operations, corrupt records) with the exact production codec.
 */

export const MANIFEST_MAX_BYTES = 64 * 1024;
const Hex = z.string().regex(/^[0-9a-f]{64}$/);
const RelPath = z
  .string()
  .min(1)
  .max(1024)
  .refine((p) => !p.startsWith("/") && !p.split("/").some((s) => s === ".." || s === "." || s === "") && !/[\0\r\n\\]/.test(p), "unsafe relative path");

export const ManifestSchema = z.strictObject({
  v: z.literal(1),
  operationId: z.uuid(),
  repository: z.strictObject({ root: z.string().min(1).max(4096), commonDir: z.string().min(1).max(4096), name: z.string().max(256) }),
  payloadSha256: Hex,
  replacementFingerprint: Hex.nullable(),
  state: z.enum(OPERATION_STATES),
  /** In-progress mutation stage at the time of the last update (null = none in progress). */
  inProgress: z.enum(["SUBMISSION", "REPLACEMENT"]).nullable(),
  files: z.array(z.strictObject({ path: RelPath, beforeSha256: Hex, afterSha256: Hex, outcome: z.enum(["PLANNED", "WRITTEN_VERIFIED", "WRITTEN_UNVERIFIED", "NOT_WRITTEN_EXTERNAL_CHANGE", "WRITE_FAILED", "WRITE_FAILED_CONTENT_UNKNOWN", "NOT_ATTEMPTED"]) })).max(1000),
  remote: z.strictObject({ expected: z.int().min(0), verified: z.int().min(0), failed: z.int().min(0), conflicts: z.int().min(0), unknown: z.int().min(0), outcome: z.string().max(40) }),
  createdAt: z.string().max(40),
  updatedAt: z.string().max(40),
});
export type OperationManifest = z.infer<typeof ManifestSchema>;

export function serializeManifest(m: OperationManifest): string {
  const body = canonicalJson(ManifestSchema.parse(m));
  return JSON.stringify({ sha256: sha256(body), manifest: body });
}

export type ManifestParse = { ok: true; manifest: OperationManifest } | { ok: false; reason: "TOO_LARGE" | "MALFORMED" | "CHECKSUM_MISMATCH" | "SCHEMA_INVALID" };

export function parseManifest(text: string): ManifestParse {
  if (Buffer.byteLength(text, "utf8") > MANIFEST_MAX_BYTES) return { ok: false, reason: "TOO_LARGE" };
  let env: unknown;
  try {
    env = JSON.parse(text);
  } catch {
    return { ok: false, reason: "MALFORMED" };
  }
  const e = env as { sha256?: unknown; manifest?: unknown };
  if (!env || typeof env !== "object" || typeof e.sha256 !== "string" || typeof e.manifest !== "string" || Object.keys(env).length !== 2) return { ok: false, reason: "MALFORMED" };
  if (sha256(e.manifest) !== e.sha256) return { ok: false, reason: "CHECKSUM_MISMATCH" };
  let inner: unknown;
  try {
    inner = JSON.parse(e.manifest);
  } catch {
    return { ok: false, reason: "MALFORMED" };
  }
  const p = ManifestSchema.safeParse(inner);
  return p.success ? { ok: true, manifest: p.data } : { ok: false, reason: "SCHEMA_INVALID" };
}

export interface ManifestStore {
  readonly durability: "MEMORY_ONLY" | "SIMULATED_DURABLE_TEST" | "DURABLE_STATE_DIRECTORY_TEST";
  save(m: OperationManifest): void;
  /** Every stored record, parsed with the strict codec (corrupt records are reported, never trusted). */
  loadAll(): Array<{ key: string; result: ManifestParse }>;
}

/** Production store: serialized records in memory (nothing on disk). `backing` lets tests share records across a simulated restart. */
export function createManifestStore(backing: Map<string, string> = new Map(), durability: ManifestStore["durability"] = "MEMORY_ONLY"): ManifestStore {
  return {
    durability,
    save(m) {
      backing.set(m.operationId, serializeManifest(m));
      while (backing.size > 256) backing.delete(backing.keys().next().value as string);
    },
    loadAll() {
      return [...backing.entries()].map(([key, text]) => ({ key, result: parseManifest(text) }));
    },
  };
}

/**
 * Restart handling: classifies stored manifests. Records left in progress are INTERRUPTED — a submission whose outcome
 * is unknown (REMOTE_OUTCOME_UNKNOWN) or a replacement that needs inspection (RECOVERY_REQUIRED). Nothing is resumed,
 * retried or rolled back automatically, and a manifest never authorizes anything.
 */
export function classifyStoredManifests(store: ManifestStore): Array<{ key: string; status: "CORRUPT"; reason: string } | { key: string; status: "INTERRUPTED"; recoveryState: "REMOTE_OUTCOME_UNKNOWN" | "RECOVERY_REQUIRED"; manifest: OperationManifest } | { key: string; status: "SETTLED"; manifest: OperationManifest }> {
  return store.loadAll().map(({ key, result }) => {
    if (!result.ok) return { key, status: "CORRUPT" as const, reason: result.reason };
    const m = result.manifest;
    if (m.inProgress === "SUBMISSION") return { key, status: "INTERRUPTED" as const, recoveryState: "REMOTE_OUTCOME_UNKNOWN" as const, manifest: m };
    if (m.inProgress === "REPLACEMENT") return { key, status: "INTERRUPTED" as const, recoveryState: "RECOVERY_REQUIRED" as const, manifest: m };
    return { key, status: "SETTLED" as const, manifest: m };
  });
}
