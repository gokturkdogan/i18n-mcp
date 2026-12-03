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
  api: z
    .strictObject({
      /** Only "disabled" is accepted until live-write blockers BLK-001…006 are resolved. */
      mode: z.literal("disabled").default("disabled"),
    })
    .prefault({}),
});

export type Config = z.infer<typeof ConfigSchema>;
