import { ProtocolError, ProtocolErrorCode, SdkError, SdkErrorCode, type ClientCapabilities } from "@modelcontextprotocol/server";
import { elicitationFormSupported, type ElicitFn } from "../diagnostics/elicitation-probe.js";
import type { PayloadPlan } from "../payload/plan-store.js";
import { canonicalJson } from "../scope/scope-store.js";
import { sha256 } from "../scope/source-text.js";

/**
 * Trusted host-mediated review confirmation (PHASE 07, ARCHITECTURE §6.2/§6.6, UI_SPECIFICATION §2a).
 *
 * The server asks the HOST to show a form-mode elicitation dialog describing the exact frozen review; only an
 * `accept` whose required booleans are all `true` confirms it. Any other outcome — unsupported, decline, cancel,
 * timeout, abort, malformed content, a required box left unticked — confirms nothing and is never retried
 * automatically. The confirmation is REVIEW-ONLY: it never authorizes an API request or a source replacement.
 */

export const REVIEW_CONFIRMATION_OUTCOMES = ["accepted", "accepted_unconfirmed", "declined", "cancelled", "timed_out", "aborted", "unsupported", "invalid", "unknown"] as const;
export type ReviewConfirmationOutcome = (typeof REVIEW_CONFIRMATION_OUTCOMES)[number];

export const FIELD_REVIEWED = "reviewedExactPlan";
export const FIELD_TRANSLATIONS = "translationsReviewed";
export const FIELD_PARTIAL = "partialCoverageAcknowledged";

/** SHA-256 over every review-relevant value of the plan (and therefore of its draft, extraction, scope and profile). */
export function bindingDigest(p: PayloadPlan, extra: { sessionId: string; serverRevision: number; replacementFingerprint: string | null }): string {
  return sha256(
    canonicalJson({
      v: 1,
      sessionId: extra.sessionId,
      serverRevision: extra.serverRevision,
      repository: p.repository,
      planFingerprint: p.fingerprint,
      body: p.sha256,
      draft: p.draft,
      extraction: p.extraction,
      scope: p.scope,
      profile: p.profile,
      candidateIds: p.candidateIds,
      entries: p.entries,
      brands: p.brands.map((b) => [b.id, b.tenantId, b.storeId]),
      tags: p.tags,
      workflowMode: p.workflowMode,
      endpoint: p.destination ? { canonical: p.destination.canonical, policyDigest: p.destination.policy.digest, allowlisted: p.destination.allowlisted } : null,
      coverage: p.extraction.coverage,
      reviewRequirements: p.reviewRequirements,
      sourcePatch: extra.replacementFingerprint,
    }),
  );
}

/** Short human-comparable code (e.g. "7F3A-91C2") shown in the view and in the host dialog. */
export function reviewCodeOf(digest: string): string {
  return `${digest.slice(0, 4)}-${digest.slice(4, 8)}`.toUpperCase();
}

/** Residual collision risk of the owner-approved WARN_ONLY policy (OD-059), taken from the plan's review requirements. */
export function unboundedDynamicKeyRisk(p: Pick<PayloadPlan, "reviewRequirements">): string[] {
  const marker = ": UNBOUNDED_DYNAMIC_KEY_USAGE";
  const keys = [...new Set(p.reviewRequirements.filter((r) => r.includes(marker)).map((r) => r.slice(0, r.indexOf(marker))))];
  if (keys.length === 0) return [];
  return [
    `Dynamic keys: ${keys.length} key(s) (${keys.slice(0, 5).join(", ")}${keys.length > 5 ? ", …" : ""}) carry UNBOUNDED_DYNAMIC_KEY_USAGE — the repository computes some localization keys entirely at runtime (no static key text), so a runtime collision with these new keys cannot be excluded locally. Local validation is not global uniqueness; the API would upsert an existing remote key.`,
  ];
}

export function confirmationMessage(p: PayloadPlan, code: string, repoName: string, branch: string | null, source: { replacements: number; files: number; additions: number; blocked: number; fingerprint: string } | null = null): string {
  const entries = p.entries.slice(0, 12).map((e) => `  • ${e.key}: "${e.tr}" → "${e.en}"`);
  return [
    `Localization MCP — REVIEW CONFIRMATION (review only: no API request, no source change).`,
    `Review code: ${code}  (compare with the code shown in the review view)`,
    `Repository: ${repoName} @ ${branch ?? "detached HEAD"}`,
    `Entries (${p.entries.length}):`,
    ...entries,
    ...(p.entries.length > 12 ? [`  … ${p.entries.length - 12} more`] : []),
    `Brands: ${p.brands.map((b) => `${b.displayName} (${b.tenantId}/${b.storeId})`).join(", ")}`,
    `Tags: ${p.tags.join(", ")} · Records: ${p.counts.records} · Body SHA-256: ${p.sha256.slice(0, 16)}…`,
    `Mode: ${p.workflowMode}${p.destination ? ` · Endpoint: ${p.destination.canonical ?? p.destination.entered ?? "(invalid)"} (NOT sent by this dialog: sending needs its own confirmation)` : ""}`,
    source
      ? `Source diff (preview; replacing needs its own confirmation): ${source.replacements} replacement(s) in ${source.files} file(s), ${source.additions} binding/import addition(s), ${source.blocked} blocked · diff fingerprint ${source.fingerprint.slice(0, 16)}`
      : "Source diff: not available for this review.",
    ...(p.extraction.coverage === "PARTIAL" ? ["Coverage: PARTIAL — some changed text could not be processed automatically and is NOT in this plan."] : []),
    ...unboundedDynamicKeyRisk(p),
    "The API upserts (existing remote records with these keys would be updated). Confirming records your review of exactly this plan — it sends nothing and changes no file; any later change invalidates it.",
  ].join("\n");
}

export interface HostConfirmationField {
  key: string;
  title: string;
  description: string;
}

/**
 * Shared trusted host-dialog core (review confirmation and the two execution confirmations). Only an `accept` with
 * every required boolean ticked confirms; everything else confirms nothing and is never retried automatically.
 */
export async function runHostConfirmation(options: {
  clientCapabilities: ClientCapabilities | undefined;
  elicit: ElicitFn;
  timeoutMs: number;
  message: string;
  fields: readonly HostConfirmationField[];
  signal?: AbortSignal;
}): Promise<{ outcome: ReviewConfirmationOutcome; detail: string; values: Record<string, boolean> | null }> {
  if (!elicitationFormSupported(options.clientCapabilities)) return { outcome: "unsupported", detail: "The client did not advertise form elicitation; no dialog was requested.", values: null };
  const properties: Record<string, { type: "boolean"; title: string; description: string; default: boolean }> = {};
  for (const f of options.fields) properties[f.key] = { type: "boolean", title: f.title, description: f.description, default: false };
  let result: { action: string; content?: Record<string, unknown> | undefined };
  try {
    result = await options.elicit(
      { mode: "form", message: options.message, requestedSchema: { type: "object", properties, required: Object.keys(properties) } },
      options.signal ? { timeout: options.timeoutMs, signal: options.signal } : { timeout: options.timeoutMs },
    );
  } catch (error) {
    if (options.signal?.aborted || (error instanceof SdkError && error.code === SdkErrorCode.ConnectionClosed)) return { outcome: "aborted", detail: "The call was cancelled or the connection closed while the dialog was pending.", values: null };
    if (error instanceof SdkError && error.code === SdkErrorCode.RequestTimeout) return { outcome: "timed_out", detail: `No answer within ${options.timeoutMs} ms.`, values: null };
    if (error instanceof SdkError && error.code === SdkErrorCode.InvalidResult) return { outcome: "invalid", detail: "The client's response failed protocol validation.", values: null };
    if (error instanceof ProtocolError && error.code === (ProtocolErrorCode.InvalidParams as number)) return { outcome: "invalid", detail: `Malformed confirmation response: ${error.message}`, values: null };
    if (error instanceof ProtocolError && error.code === (ProtocolErrorCode.MethodNotFound as number)) return { outcome: "unsupported", detail: "The client rejected the elicitation request as unknown.", values: null };
    if (error instanceof ProtocolError || error instanceof SdkError) return { outcome: "unknown", detail: `Elicitation failed: ${error.message}`, values: null };
    throw error;
  }
  if (result.action === "decline") return { outcome: "declined", detail: "The developer declined.", values: null };
  if (result.action === "cancel") return { outcome: "cancelled", detail: "The dialog was cancelled or dismissed.", values: null };
  if (result.action !== "accept") return { outcome: "invalid", detail: "Unrecognized elicitation action.", values: null };
  const c = result.content ?? {};
  const vals = Object.keys(properties).map((k) => c[k]);
  if (vals.some((v) => typeof v !== "boolean")) return { outcome: "invalid", detail: "Accepted, but a required confirmation field was missing or not a boolean.", values: null };
  const values = Object.fromEntries(Object.keys(properties).map((k) => [k, c[k] === true]));
  if (vals.some((v) => v !== true)) return { outcome: "accepted_unconfirmed", detail: "Accepted without ticking every required confirmation: not a confirmation.", values };
  return { outcome: "accepted", detail: "Accepted with every required confirmation ticked.", values };
}

export async function runReviewElicitation(options: {
  clientCapabilities: ClientCapabilities | undefined;
  elicit: ElicitFn;
  timeoutMs: number;
  message: string;
  partial: boolean;
  signal?: AbortSignal;
}): Promise<{ outcome: ReviewConfirmationOutcome; detail: string; acknowledgements: { reviewedExactPlan: boolean; translationsReviewed: boolean; partialCoverageAcknowledged: boolean | null } | null }> {
  const fields: HostConfirmationField[] = [
    { key: FIELD_REVIEWED, title: "I reviewed exactly this localization plan (same review code)", description: "Keys, Turkish and English values, brands, tags and the JSON body shown in the review." },
    { key: FIELD_TRANSLATIONS, title: "I reviewed the English translations and key names", description: "Linguistic suitability and naming; the server only checks structure and local key rules." },
    ...(options.partial ? [{ key: FIELD_PARTIAL, title: "I acknowledge the extraction is PARTIAL", description: "Some changed text was not processed automatically and is not part of this plan." }] : []),
  ];
  const r = await runHostConfirmation({ clientCapabilities: options.clientCapabilities, elicit: options.elicit, timeoutMs: options.timeoutMs, message: options.message, fields, ...(options.signal ? { signal: options.signal } : {}) });
  const acknowledgements = r.values ? { reviewedExactPlan: r.values[FIELD_REVIEWED] === true, translationsReviewed: r.values[FIELD_TRANSLATIONS] === true, partialCoverageAcknowledged: options.partial ? r.values[FIELD_PARTIAL] === true : null } : null;
  return { outcome: r.outcome, detail: r.detail, acknowledgements };
}
