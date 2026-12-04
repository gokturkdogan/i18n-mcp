import { isAbsolute } from "node:path";
import { z } from "zod";
import { LOG_LEVELS } from "../logging/logger.js";
import { containsControlCharacters } from "../security/paths.js";

/**
 * Local configuration schema (OD-020, ARCHITECTURE.md §9).
 *
 * Unknown keys are rejected. There is deliberately no field that enables API
 * writes or source replacement: `api.mode` accepts only "disabled" in PHASE 01.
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
  api: z
    .strictObject({
      /** Only "disabled" is accepted until live-write blockers BLK-001…006 are resolved. */
      mode: z.literal("disabled").default("disabled"),
    })
    .prefault({}),
});

export type Config = z.infer<typeof ConfigSchema>;
