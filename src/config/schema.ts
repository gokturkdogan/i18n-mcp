import { isAbsolute } from "node:path";
import { z } from "zod";
import { LOG_LEVELS } from "../logging/logger.js";
import { containsControlCharacters } from "../security/paths.js";

/**
 * Local configuration schema (OD-020, ARCHITECTURE.md §9).
 *
 * Unknown keys are rejected. No field AUTHORIZES an API request or a source write: every execution needs a host-confirmed,
 * single-use authorization. `activation` only records the OWNER's policy decisions that are preconditions for offering
 * execution at all (activation milestone): durable value-free operation records + cross-process locks (OD-016 /
 * BLK-009) and the production source-writer strategy (OD-052). All default to DISABLED. The file lives outside every
 * repository; group/world-writable files are rejected by the loader.
 */

const AbsolutePath = z
  .string()
  .min(1)
  .max(4096)
  .refine((p) => !containsControlCharacters(p), "must not contain control characters")
  .refine((p) => isAbsolute(p), "must be an absolute path");

export const ConfigSchema = z.strictObject({
  logLevel: z.enum(LOG_LEVELS).default("info"),
  workspace: z
    .strictObject({
      /** Optional allowlist. When non-empty, a target repository root must lie inside one of these directories. */
      allowedRoots: z.array(AbsolutePath).max(50).default([]),
    })
    .prefault({}),
  diagnostics: z
    .strictObject({
      elicitationTimeoutMs: z.int().min(100).max(600_000).default(120_000),
      rootsTimeoutMs: z.int().min(100).max(60_000).default(5_000),
    })
    .prefault({}),
  /** Git Scope Isolation Engine policy and resource limits (PHASE 02, GIT_SCOPE_POLICY §13). */
  scope: z
    .strictObject({
      sourceExtensions: z
        .array(z.string().regex(/^\.[A-Za-z0-9]+$/))
        .min(1)
        .max(50)
        .default([".html", ".htm", ".js", ".jsx", ".ts", ".tsx", ".vue", ".svelte"]),
      excludedDirectories: z
        .array(z.string().regex(/^[^/\\]+$/))
        .max(100)
        .default(["node_modules", ".git", "dist", "build", "coverage", ".next", ".nuxt", ".output", ".svelte-kit", ".angular", ".turbo", ".cache", ".vercel"]),
      maxChangedFiles: z.int().min(1).max(20_000).default(2_000),
      maxFileBytes: z.int().min(1_024).max(10 * 1024 * 1024).default(1024 * 1024),
      maxTotalBytes: z.int().min(1_024).max(256 * 1024 * 1024).default(32 * 1024 * 1024),
      maxEditDistance: z.int().min(100).max(10_000).default(2_000),
      maxScopes: z.int().min(1).max(64).default(16),
      ttlMs: z.int().min(60_000).max(24 * 60 * 60 * 1000).default(30 * 60 * 1000),
      maxConcurrentOperations: z.int().min(1).max(8).default(2),
      maxResponseFiles: z.int().min(10).max(2_000).default(200),
      gitTimeoutMs: z.int().min(1_000).max(120_000).default(15_000),
      maxGitOutputBytes: z.int().min(1024 * 1024).max(256 * 1024 * 1024).default(32 * 1024 * 1024),
    })
    .prefault({}),
  /** Repository Intelligence Engine limits (PHASE 03, REPOSITORY_INTELLIGENCE.md §10). */
  intel: z
    .strictObject({
      /** Tracked + non-ignored untracked paths enumerated from Git (repository-wide, not the changed-file limit). */
      maxInventoryFiles: z.int().min(100).max(1_000_000).default(200_000),
      /** Files that are read and analyzed (rules, docs, manifests, resources, sources). */
      maxRelevantFiles: z.int().min(10).max(200_000).default(30_000),
      maxFileBytes: z.int().min(1_024).max(16 * 1024 * 1024).default(2 * 1024 * 1024),
      maxRuleFileBytes: z.int().min(1_024).max(4 * 1024 * 1024).default(256 * 1024),
      maxTotalBytes: z.int().min(1024 * 1024).max(2 * 1024 * 1024 * 1024).default(256 * 1024 * 1024),
      maxIndexedKeys: z.int().min(100).max(2_000_000).default(300_000),
      maxLocationsPerKey: z.int().min(1).max(1_000).default(20),
      maxDynamicPatterns: z.int().min(10).max(200_000).default(20_000),
      maxRuleReferenceDepth: z.int().min(0).max(10).default(3),
      maxProfiles: z.int().min(1).max(32).default(4),
      ttlMs: z.int().min(60_000).max(24 * 60 * 60 * 1000).default(30 * 60 * 1000),
      maxResponseItems: z.int().min(10).max(2_000).default(200),
      maxCheckKeys: z.int().min(1).max(1_000).default(200),
    })
    .prefault({}),
  /** Static text extraction limits (PHASE 04, EXTRACTION_POLICY §10). File size and edit distance reuse scope.* limits. */
  extraction: z
    .strictObject({
      maxTotalParsedBytes: z.int().min(1024 * 1024).max(1024 * 1024 * 1024).default(64 * 1024 * 1024),
      maxNodesPerFile: z.int().min(100).max(2_000_000).default(100_000),
      maxCandidates: z.int().min(1).max(100_000).default(5_000),
      maxMatchingCells: z.int().min(1_000).max(50_000_000).default(1_000_000),
      maxListedExclusions: z.int().min(10).max(100_000).default(5_000),
      maxExtractions: z.int().min(1).max(32).default(8),
      ttlMs: z.int().min(60_000).max(24 * 60 * 60 * 1000).default(30 * 60 * 1000),
      maxResponseItems: z.int().min(10).max(2_000).default(200),
    })
    .prefault({}),
  /** Translation drafts and same-session key reservations (PHASE 05, KEY_TRANSLATION_POLICY). In memory only. */
  translation: z
    .strictObject({
      maxDrafts: z.int().min(1).max(32).default(8),
      ttlMs: z.int().min(60_000).max(24 * 60 * 60 * 1000).default(30 * 60 * 1000),
      maxReservations: z.int().min(10).max(100_000).default(5_000),
      maxProposalsPerSubmission: z.int().min(1).max(1_000).default(200),
      maxResponseItems: z.int().min(10).max(2_000).default(200),
    })
    .prefault({}),
  /** Server-owned payload plans (PHASE 06). In memory only. */
  payloadPlans: z
    .strictObject({
      maxPlans: z.int().min(1).max(32).default(8),
      ttlMs: z.int().min(60_000).max(24 * 60 * 60 * 1000).default(30 * 60 * 1000),
    })
    .prefault({}),
  /** Interactive review sessions and review confirmations (PHASE 07). In memory only. */
  review: z
    .strictObject({
      maxSessions: z.int().min(1).max(32).default(8),
      ttlMs: z.int().min(60_000).max(24 * 60 * 60 * 1000).default(60 * 60 * 1000),
      confirmationTtlMs: z.int().min(60_000).max(4 * 60 * 60 * 1000).default(15 * 60 * 1000),
      maxEntries: z.int().min(10).max(1_000).default(200),
    })
    .prefault({}),
  /** Localization operations (PHASE 09): bounded in-memory records with the exact retained payload. Nothing is persisted. */
  operations: z
    .strictObject({
      maxOperations: z.int().min(1).max(64).default(16),
      ttlMs: z.int().min(60_000).max(7 * 24 * 60 * 60 * 1000).default(24 * 60 * 60 * 1000),
    })
    .prefault({}),
  /** Source replacement plans (PHASE 08). In memory only; preview only — production replacement is disabled. */
  replacement: z
    .strictObject({
      maxPlans: z.int().min(1).max(32).default(8),
      ttlMs: z.int().min(60_000).max(24 * 60 * 60 * 1000).default(30 * 60 * 1000),
      maxDiffChars: z.int().min(10_000).max(2_000_000).default(200_000),
    })
    .prefault({}),
  api: z
    .strictObject({
      /** Legacy PHASE 01 field, accepted for compatibility; it enables nothing and disables nothing. */
      mode: z.literal("disabled").optional(),
      /** Bounded request time (no retry ever follows a timeout). */
      timeoutMs: z.int().min(1_000).max(120_000).default(30_000),
      /** Bounded response size; larger responses are an UNKNOWN outcome. */
      maxResponseBytes: z.int().min(16 * 1024).max(16 * 1024 * 1024).default(1024 * 1024),
    })
    .prefault({}),
  /** Owner activation policy (OD-016, OD-052). Defaults keep every execution path unavailable. */
  activation: z
    .strictObject({
      /** Durable value-free operation records and cross-process locks in ~/.config/localization-mcp/state (OD-016, BLK-009). */
      stateDirectory: z.enum(["DISABLED", "ENABLED"]).default("DISABLED"),
      /** Production source-writer strategy (OD-052): DISABLED or in-place (ADR-012). ATOMIC_SAME_DIRECTORY is accepted as a value but every replacement is refused before any change (metadata safety, OD-058). */
      sourceWriter: z.enum(["DISABLED", "IN_PLACE", "ATOMIC_SAME_DIRECTORY"]).default("DISABLED"),
    })
    .prefault({}),
});

export type Config = z.infer<typeof ConfigSchema>;
