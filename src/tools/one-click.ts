import { submitDirect, replaceSource, type ReplacementArgs } from "../operation/executor.js";
import type { LocalizationOperation } from "../operation/store.js";
import { requireValidConfig, activationPolicy, type ToolContext } from "./context.js";
import { directSubmissionGate, executionEnv, oneClickBlockers, rawResponseOf } from "./execution.js";
import { withSlot } from "./git-scope.js";
import { createOperationRecord, replacementIdentity } from "./operations.js";
import { validatePlanFully } from "./payload-plan.js";
import { reviewState, type ReviewState } from "./review.js";
import { executionBinding, isRunning, type ExecutionView, type OneClickRun } from "./one-click-state.js";
import { validateReplacementFully } from "./source-diff.js";

/**
 * Unified one-click execution (owner decision): ONE Send Request click on the exact reviewed plan authorizes
 * (1) one POST of the exact reviewed JSON and (2) — only after a complete, verified success response for every record —
 * the automatic localization of exactly the bound source occurrences. There is no other dialog, button or tool call.
 *
 * The click is proven by the caller (the browser adapter consumes a single-use execution capability bound to
 * `executionBinding`); this service re-checks that binding against the current server state, re-runs the preflight,
 * fully revalidates plan and source diff, and then runs the EXISTING executor (locks, payload ledger, write-ahead
 * records, single-use internal authorizations, one attempt, IN_PLACE writer, recovery classification). The run is
 * server-owned: it continues when the page is closed and is never restarted automatically.
 */

export interface OneClickTestOptions {
  /** Test-only writer fault injection (never set by production code). */
  writerHooks?: ReplacementArgs["writerHooks"];
  fsOverrides?: ReplacementArgs["fsOverrides"];
}

const now = () => new Date().toISOString();

function setView(run: OneClickRun, patch: Partial<ExecutionView>): void {
  run.view = { ...run.view, ...patch };
}

/** Starts the one-click execution for a review whose current binding equals `binding`. Returns immediately. */
export function startOneClick(ctx: ToolContext, reviewSessionId: string, binding: string, test?: OneClickTestOptions): { ok: true } | { ok: false; reason: string } {
  const existing = ctx.oneClickRuns.get(reviewSessionId);
  if (isRunning(existing?.view)) return { ok: false, reason: "the request is already running" };
  let st: ReviewState;
  try {
    st = reviewState(ctx, reviewSessionId);
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
  if (executionBinding(st) !== binding) return { ok: false, reason: "the review changed after it was shown; nothing was sent (reload to see the current plan)" };
  if (!st.directSubmission.enabled) return { ok: false, reason: st.directSubmission.reasons.join("; ") || "sending is not available" };
  const run: OneClickRun = { view: { status: "VALIDATING", running: true, operationId: null, startedAt: now(), finishedAt: null, api: null, source: null, message: "Validating localization…" }, raw: null, checks: [] };
  ctx.oneClickRuns.set(reviewSessionId, run);
  void execute(ctx, st, run, test).catch((error: unknown) => {
    ctx.logger.error("one-click execution failed unexpectedly", { error });
    const op = run.view.operationId ? ctx.operationStore.lookup(run.view.operationId) : null;
    const sent = !!op && op.ok && op.operation.submission !== null;
    setView(run, { status: sent ? "RECOVERY_REQUIRED" : "FAILED", running: false, finishedAt: now(), message: sent ? "Internal error after the request was sent: inspect the operation (no automatic retry)." : "Internal error before sending: nothing was sent and source files were not changed." });
  });
  return { ok: true };
}

async function execute(ctx: ToolContext, st: ReviewState, run: OneClickRun, test?: OneClickTestOptions): Promise<void> {
  const config = requireValidConfig(ctx);
  const finish = (patch: Partial<ExecutionView>) => setView(run, { ...patch, running: false, finishedAt: now() });
  const planFound = st.plan ? ctx.planStore.lookup(st.plan.planId) : null;
  const rpFound = st.replacement ? ctx.replacementStore.lookup(st.replacement.replacementPlanId) : null;
  if (!planFound?.ok || !rpFound?.ok) return finish({ status: "FAILED", message: "The reviewed plan is no longer available. Nothing was sent; source files were not changed." });
  const plan = planFound.plan;
  const rp = rpFound.plan;

  // 1. Preflight + full revalidation BEFORE anything is sent (predictable replacement blockers never surface afterwards).
  const active = ctx.operationStore.activeForPlan(plan.planId);
  const blockers = oneClickBlockers(ctx, { stale: false, plan, replacement: rp, replacementIssues: [], currentOperation: active, running: false });
  if (blockers.length) return finish({ status: "FAILED", message: `Not sent: ${blockers.join("; ")}. Source files were not changed.` });
  const problems = await withSlot(ctx, config, async () => [...(await validatePlanFully(ctx, config, plan)).map((r) => `${r.code}: ${r.detail}`), ...(await validateReplacementFully(ctx, config, rp)).map((r) => `${r.code}: ${r.detail}`)]);
  if (problems.length) return finish({ status: "FAILED", message: `Not sent: the repository or the review changed since it was prepared (${problems[0] ?? ""}). Source files were not changed.` });
  let op: LocalizationOperation;
  if (active && active.state === "PREPARED" && active.identity.replacementPlan?.fingerprint === rp.fingerprint) op = active;
  else op = createOperationRecord(ctx, plan, replacementIdentity(rp), []);
  setView(run, { operationId: op.operationId, status: "SENDING", message: "Sending request…" });

  // 2. One POST of the exact retained JSON through the existing executor (no dialog: the click authorized it).
  const gate = directSubmissionGate(ctx, plan, { planCurrent: true, evidenceValid: true });
  const env = executionEnv(ctx);
  const sent = await submitDirect(env, op.operationId, {
    transport: ctx.transport,
    destinationCanonical: gate.destination?.canonical ?? "",
    gateBlockers: gate.blockers,
    timeoutMs: config.api.timeoutMs,
    maxResponseBytes: config.api.maxResponseBytes,
    revalidate: () => withSlot(ctx, config, async () => (await validatePlanFully(ctx, config, plan)).map((x) => `${x.code}: ${x.detail}`)),
    confirm: () => Promise.resolve({ ok: true }),
  });
  if (!sent.ok) return finish({ status: "FAILED", api: { outcome: "NOT_SENT", httpStatus: null, confirmed: 0, expected: op.payload.records.length, summary: `API request not sent: ${sent.reason}` }, source: { status: "NOT_CHANGED", localized: 0, files: 0, summary: "Source files were not changed." }, message: "API request not sent. Source files were not changed." });
  const a = sent.api;
  const counts = a.analysis?.counts;
  const expected = counts?.expected ?? op.payload.records.length;
  const confirmed = counts?.confirmed ?? 0;
  run.raw = rawResponseOf(a.responseBody);
  run.checks = (a.analysis?.records ?? []).slice(0, 500).map((r) => `${r.key} @ ${r.tenantId}/${r.storeId}: ${r.state}${r.detail ? ` — ${r.detail}` : ""}`);
  const notChanged = { status: "NOT_CHANGED" as const, localized: 0, files: 0, summary: "Source files were not changed." };
  if (a.mutationOutcome === "NOT_SENT") return finish({ status: "FAILED", api: { outcome: "NOT_SENT", httpStatus: a.httpStatus, confirmed: 0, expected, summary: `API request not sent (${a.notes[0] ?? a.classification}).` }, source: notChanged, message: "API request failed before sending. Source files were not changed." });
  if (a.mutationOutcome === "UNKNOWN") return finish({ status: "UNKNOWN_REMOTE", api: { outcome: "UNKNOWN", httpStatus: a.httpStatus, confirmed, expected, summary: `Remote outcome unknown (${a.notes[0] ?? a.classification}); not retried.` }, source: notChanged, message: "The API result is uncertain and was not retried. Source files were not changed." });
  if (a.mutationOutcome !== "CONFIRMED") return finish({ status: "FAILED", api: { outcome: a.mutationOutcome, httpStatus: a.httpStatus, confirmed, expected, summary: `API response not complete: ${confirmed}/${expected} records confirmed (${a.classification}).` }, source: notChanged, message: "The API response was not a complete success. Source files were not changed." });

  // 3. Complete verified response → automatic source localization of exactly the bound diff (same operation).
  const apiView = { outcome: "CONFIRMED", httpStatus: a.httpStatus, confirmed, expected, summary: `${confirmed}/${expected} records successfully upserted.` };
  setView(run, { status: "LOCALIZING", api: apiView, message: "Localizing source files…" });
  const replaced = await replaceSource(env, op.operationId, {
    replacementPlan: rp,
    root: op.identity.repository.root,
    commonDir: op.identity.repository.commonDir,
    maxFileBytes: config.scope.maxFileBytes,
    writerMode: activationPolicy(ctx).sourceWriter,
    revalidate: () => withSlot(ctx, config, async () => (await validateReplacementFully(ctx, config, rp)).map((x) => `${x.code}: ${x.detail}`)),
    confirm: () => Promise.resolve({ ok: true }),
    ...(test?.writerHooks ? { writerHooks: test.writerHooks } : {}),
    ...(test?.fsOverrides ? { fsOverrides: test.fsOverrides } : {}),
  });
  if (!replaced.ok) return finish({ status: "API_OK_SOURCE_NOT_CHANGED", api: apiView, source: { status: "BLOCKED", localized: 0, files: 0, summary: `Source replacement blocked: ${replaced.reason}` }, message: "API succeeded; source replacement was blocked. Nothing was re-sent." });
  const final = replaced.operation;
  const files = final.replacement?.files ?? [];
  const written = files.filter((f) => f.outcome === "WRITTEN_VERIFIED").length;
  if (final.state === "COMPLETED") return finish({ status: "COMPLETED", api: apiView, source: { status: "COMPLETED", localized: rp.counts.replacements, files: rp.counts.files, summary: `${rp.counts.replacements} static text(s) localized across ${rp.counts.files} file(s).` }, message: "Localization completed." });
  if (final.state === "RECOVERY_REQUIRED") return finish({ status: "RECOVERY_REQUIRED", api: apiView, source: { status: "RECOVERY_REQUIRED", localized: 0, files: written, summary: `Source replacement incomplete: ${written}/${files.length} file(s) written and verified; inspect recovery (no automatic rollback or retry).` }, message: "API succeeded; source replacement needs recovery. Nothing was re-sent." });
  return finish({ status: "API_OK_SOURCE_NOT_CHANGED", api: apiView, source: { status: "BLOCKED", localized: 0, files: 0, summary: `Source replacement did not run (${final.state}): ${final.blockers[0] ?? "see operation status"}` }, message: "API succeeded; source files were not changed. Nothing was re-sent." });
}
