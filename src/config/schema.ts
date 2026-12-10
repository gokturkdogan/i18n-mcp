import { isAbsolute } from "node:path";
import { z } from "zod";
import { LOG_LEVELS } from "../logging/logger.js";
import { containsControlCharacters } from "../security/paths.js";

/**
 * Local configuration schema (ARCHITECTURE.md).
 *
 * Unknown keys are rejected. No field AUTHORIZES an API request or a source write: every execution needs a host-confirmed,
 * single-use authorization. `activation` only records the OWNER's policy decisions that are preconditions for offering
 * execution at all: durable value-free operation records + cross-process locks, and the production source-writer strategy. All default to DISABLED. The file lives outside every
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
  /** Git Scope Isolation Engine policy and resource limits (GIT_SCOPE_POLICY §13). */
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
  /** Repository Intelligence Engine limits (REPOSITORY_INTELLIGENCE.md §10). */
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
  /** Static text extraction limits (EXTRACTION_POLICY §10). File size and edit distance reuse scope.* limits. */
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
  /** Translation drafts and same-session key reservations (KEY_TRANSLATION_POLICY). In memory only. */
  translation: z
    .strictObject({
      maxDrafts: z.int().min(1).max(32).default(8),
      ttlMs: z.int().min(60_000).max(24 * 60 * 60 * 1000).default(30 * 60 * 1000),
      maxReservations: z.int().min(10).max(100_000).default(5_000),
      maxProposalsPerSubmission: z.int().min(1).max(1_000).default(200),
      maxResponseItems: z.int().min(10).max(2_000).default(200),
    })
    .prefault({}),
  /** Server-owned payload plans. In memory only. */
  payloadPlans: z
    .strictObject({
      maxPlans: z.int().min(1).max(32).default(8),
      ttlMs: z.int().min(60_000).max(24 * 60 * 60 * 1000).default(30 * 60 * 1000),
    })
    .prefault({}),
  /** Interactive review sessions and review confirmations. In memory only. */
  review: z
    .strictObject({
      maxSessions: z.int().min(1).max(32).default(8),
      ttlMs: z.int().min(60_000).max(24 * 60 * 60 * 1000).default(60 * 60 * 1000),
      confirmationTtlMs: z.int().min(60_000).max(4 * 60 * 60 * 1000).default(15 * 60 * 1000),
      maxEntries: z.int().min(10).max(1_000).default(200),
      /** Local Browser Review (loopback-only presentation transport, started lazily). Review/edit/export only. */
      browser: z
        .strictObject({
          /** One-time bootstrap capability lifetime (from link creation to the browser's exchange). */
          bootstrapTtlMs: z.int().min(5_000).max(10 * 60 * 1000).default(2 * 60 * 1000),
          /** A browser session ends after this much inactivity. */
          idleTtlMs: z.int().min(60_000).max(4 * 60 * 60 * 1000).default(20 * 60 * 1000),
          /** Absolute browser session lifetime (never longer than its review session). */
          maxLifetimeMs: z.int().min(60_000).max(24 * 60 * 60 * 1000).default(60 * 60 * 1000),
          /** Concurrent browser sessions per server process. */
          maxSessions: z.int().min(1).max(16).default(6),
        })
        .prefault({}),
    })
    .prefault({}),
  /** Localization operations: bounded in-memory records with the exact retained payload. Nothing is persisted. */
  operations: z
    .strictObject({
      maxOperations: z.int().min(1).max(64).default(16),
      ttlMs: z.int().min(60_000).max(7 * 24 * 60 * 60 * 1000).default(24 * 60 * 60 * 1000),
    })
    .prefault({}),
  /** Source replacement plans. In memory only; preview only — production replacement is disabled. */
  replacement: z
    .strictObject({
      maxPlans: z.int().min(1).max(32).default(8),
      ttlMs: z.int().min(60_000).max(24 * 60 * 60 * 1000).default(30 * 60 * 1000),
      maxDiffChars: z.int().min(10_000).max(2_000_000).default(200_000),
    })
    .prefault({}),
  api: z
    .strictObject({
      /** Legacy field, accepted for compatibility; it enables nothing and disables nothing. */
      mode: z.literal("disabled").optional(),
      /** Bounded request time (no retry ever follows a timeout). */
      timeoutMs: z.int().min(1_000).max(120_000).default(30_000),
      /** Bounded response size; larger responses are an UNKNOWN outcome. */
      maxResponseBytes: z.int().min(16 * 1024).max(16 * 1024 * 1024).default(1024 * 1024),
    })
    .prefault({}),
  /** Owner activation policy. Defaults keep every execution path unavailable. */
  activation: z
    .strictObject({
      /** Durable value-free operation records and cross-process locks in ~/.config/localization-mcp/state. */
      stateDirectory: z.enum(["DISABLED", "ENABLED"]).default("DISABLED"),
      /** Production source-writer strategy: DISABLED or in-place. ATOMIC_SAME_DIRECTORY is accepted as a value but every replacement is refused before any change (metadata safety). */
      sourceWriter: z.enum(["DISABLED", "IN_PLACE", "ATOMIC_SAME_DIRECTORY"]).default("DISABLED"),
      /**
       * Owner-approved execution hosts: exact MCP clientInfo.name values that may reach the execution tools. Empty (the
       * default) = no client may send or write. A listed client must ALSO advertise MCP Apps and form elicitation. Client
       * identity and capabilities are self-reported, so this is an owner trust decision, never authentication.
       */
      executionHosts: z
        .array(
          z
            .string()
            .min(1)
            .max(128)
            .refine((s) => !containsControlCharacters(s), "must not contain control characters"),
        )
        .max(8)
        .default([]),
    })
    .prefault({}),
});

export type Config = z.infer<typeof ConfigSchema>;
