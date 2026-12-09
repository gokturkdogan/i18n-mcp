import { safeReadRepoFile } from "../scope/path-policy.js";
import { sha256 } from "../scope/source-text.js";

/**
 * Read-only recovery inspection (PHASE 09 §14). Classifies each file an operation planned to write from FRESH
 * evidence, using only server-owned paths and hashes (operation identity or a strictly parsed manifest) through the
 * path guard. It never writes, never runs Git and never reconstructs content: there is no preimage backup, so lost
 * original bytes cannot be restored by the MCP. Recommendations are manual actions for the developer.
 */

export type RecoveryClass = "MATCHES_ORIGINAL" | "MATCHES_EXPECTED_RESULT" | "MATCHES_NEITHER" | "MISSING_OR_UNREADABLE" | "UNSAFE_OR_AMBIGUOUS";

export interface RecoveryFile {
  path: string;
  classification: RecoveryClass;
  observedSha256: string | null;
  beforeSha256: string;
  afterSha256: string;
  manualAction: string;
}

export interface RecoveryInspection {
  files: RecoveryFile[];
  summary: Record<RecoveryClass, number>;
  manualInterventionRequired: boolean;
  automaticRecovery: "NOT_AVAILABLE";
  notes: string[];
}

const ACTION: Record<RecoveryClass, string> = {
  MATCHES_ORIGINAL: "Not modified by the operation (original content). No action needed for this file; its occurrences are still static text.",
  MATCHES_EXPECTED_RESULT: "Contains exactly the planned localization edits. Review it like any working-tree change; do not edit it to 'retry'.",
  MATCHES_NEITHER: "MANUAL INTERVENTION REQUIRED: the content is neither the original nor the planned result (torn write or external edit). Compare it with the planned diff and fix it by hand; the MCP cannot restore the original bytes.",
  MISSING_OR_UNREADABLE: "MANUAL INTERVENTION REQUIRED: the file is missing or cannot be read safely. Check it with your own tools.",
  UNSAFE_OR_AMBIGUOUS: "MANUAL INTERVENTION REQUIRED: the path is no longer a safe regular file inside the repository (symlink, directory or other type). Nothing was read through it.",
};

export async function inspectRecovery(root: string, files: ReadonlyArray<{ path: string; beforeSha256: string; afterSha256: string }>, maxBytes: number): Promise<RecoveryInspection> {
  const out: RecoveryFile[] = [];
  for (const f of files) {
    const r = await safeReadRepoFile(root, f.path, maxBytes);
    let classification: RecoveryClass;
    let observed: string | null = null;
    if (!r.ok) classification = r.reason === "MISSING" || r.reason === "FILE_TOO_LARGE" ? "MISSING_OR_UNREADABLE" : "UNSAFE_OR_AMBIGUOUS";
    else {
      observed = sha256(r.bytes);
      classification = observed === f.beforeSha256 ? "MATCHES_ORIGINAL" : observed === f.afterSha256 ? "MATCHES_EXPECTED_RESULT" : "MATCHES_NEITHER";
    }
    out.push({ path: f.path, classification, observedSha256: observed, beforeSha256: f.beforeSha256, afterSha256: f.afterSha256, manualAction: ACTION[classification] });
  }
  const summary: Record<RecoveryClass, number> = { MATCHES_ORIGINAL: 0, MATCHES_EXPECTED_RESULT: 0, MATCHES_NEITHER: 0, MISSING_OR_UNREADABLE: 0, UNSAFE_OR_AMBIGUOUS: 0 };
  for (const f of out) summary[f.classification] += 1;
  return {
    files: out,
    summary,
    manualInterventionRequired: summary.MATCHES_NEITHER + summary.MISSING_OR_UNREADABLE + summary.UNSAFE_OR_AMBIGUOUS > 0,
    automaticRecovery: "NOT_AVAILABLE",
    notes: [
      "Read-only inspection of fresh file contents; no file was written and no Git command was run.",
      "No automatic rollback, retry or restore exists. Never use git reset/checkout/restore/stash/clean on the developer's behalf; the developer decides.",
      "Original bytes are not backed up by the MCP: content that matches neither hash cannot be reconstructed.",
    ],
  };
}
