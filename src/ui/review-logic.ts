/**
 * Pure view logic of the interactive localization review (UI_SPECIFICATION.md).
 *
 * Inlined into the page via Function.prototype.toString() (see page-shared.ts): the unit-tested code is the
 * code the view runs. NO imports may be referenced by the functions in REVIEW_FUNCTIONS. The page is never
 * authoritative: entries, validation results, payload, counts, destination assessment, review code and confirmation
 * state all come from the server (localization_open_review / localization_update_review), correlated by the review
 * session ID and a strictly increasing request revision. Stale, foreign or out-of-order results are rejected.
 */

export interface ReviewServerState {
  reviewSessionId: string;
  serverRevision: number;
  appliedRequestRevision: number;
  build: string;
  repository: { name: string; branch: string | null };
  eligibleFiles: number;
  extraction: { boundaryOccurrences: number; selectedOccurrences: number; coverage: string; partial: boolean; notInReview: number | null };
  warnings: string[];
  draft: { draftId: string; revision: number; status: string };
  entries: Array<{ candidateId: string; path: string; line: number; column: number; component: string; purpose: string; tr: string; key: string | null; en: string | null; status: string; reasons: Array<{ code: string; detail: string }>; review: string[]; trReview: string[] }>;
  entriesTruncated: boolean;
  excluded: Array<{ candidateId: string; path: string; line: number; tr: string }>;
  brands: Array<{ id: string; displayName: string; tenantId: number; storeId: number }>;
  selection: { brandIds: string[]; tags: string[]; workflowMode: string; endpoint: string };
  defaults: { tags: string[]; endpoint: string; method: string };
  plan: null | {
    planId: string;
    fingerprint: string;
    sha256: string;
    json: string;
    counts: { logicalKeys: number; brands: number; records: number; languageValues: number };
    destination: null | { entered: string | null; canonical: string | null; syntaxStatus: string | null; allowlisted: boolean; allowlistSource: string | null; transport: string | null; blockers: string[] };
    gate: { blockers: string[] };
    exportWarnings: string[];
    reviewRequirements: string[];
    reviewCode: string;
  };
  planIssues: string[];
  confirmation: null | { status: string; reviewCode: string; planFingerprint: string; confirmedAt: string; expiresAt: string; acknowledgements: { partialCoverageAcknowledged: boolean | null } };
  confirmationHistory: Array<{ status: string; reviewCode: string; invalidatedReason: string | null }>;
  separation: Record<string, string>;
  directSubmissionReasons: string[];
  sourceReplacementReason: string;
  /** Server-computed availability (activation): the view only enables the buttons; execution is checked again server-side. */
  directSubmissionEnabled: boolean;
  sourceReplacementEnabled: boolean;
  manualResponseEnabled: boolean;
  manualResponseReason: string;
  /** Source diff preview (server-built, inert text) or null. */
  replacement: null | {
    replacementPlanId: string;
    fingerprint: string;
    eligibility: string;
    counts: { selected: number; files: number; replacements: number; bindingAdditions: number; blocked: number };
    files: Array<{ path: string; replacements: number; additions: number; binding: string | null; diff: string; diffTruncated: boolean }>;
    blocked: Array<{ candidateId: string; path: string; line: number; reason: string; detail: string; requiredEdit: string | null }>;
    coverageRestrictions: string[];
    execution: { status: string; blockers: string[] };
  };
  replacementIssues: string[];
  /** Permanent staleness reasons (the review only reports once stale). */
  stale: string[] | null;
  /** Compact operation status (newest operation prepared from one of this review's plans). */
  operation: null | {
    operationId: string;
    state: string;
    terminal: boolean;
    workflowMode: string;
    currentPlan: boolean;
    payloadSha256: string;
    replacementPlanId: string | null;
    replacementFingerprint: string | null;
    remote: { outcome: string; origin: string; expected: number; confirmed: number; missingOrMismatched: number; unresolved: number };
    replacement: { status: string; affectedFiles: number; written: number; failed: number; notAttempted: number };
    recoveryRequired: boolean;
    blockers: string[];
  };
  operationCount: number;
  /** Progress/result of the one-click Send Request for this review (server-owned run). */
  execution: null | {
    status: string;
    running: boolean;
    operationId: string | null;
    api: { outcome: string; httpStatus: number | null; confirmed: number; expected: number; summary: string } | null;
    source: { status: string; localized: number; files: number; summary: string } | null;
    message: string;
  };
}

export interface ReviewViewState {
  sessionId: string | null;
  server: ReviewServerState | null;
  stateSource: "none" | "native" | "fallback";
  checks: { connect: string; native: string; fallback: string; readiness: string };
  /** Local, not yet applied edits per candidate. */
  edits: Record<string, { key: string; en: string }>;
  /** Edits queued by "Apply" for the next request. */
  queuedEdits: Array<{ candidateId: string; key: string; en: string }>;
  /** Desired selection of candidate IDs when changed locally (null = unchanged). */
  keep: string[] | null;
  brands: string[];
  tags: string[];
  tagDraft: string;
  tagMessage: string;
  endpoint: string;
  mode: string;
  dirty: boolean;
  refresh: boolean;
  sentRevision: number;
  /** The request in flight and the exact edit values it carries (an edit typed meanwhile is kept, not dropped). */
  inFlight: { revision: number; edits: string[]; values?: Record<string, { key: string; en: string }> } | null;
  rejectedResults: number;
  copy: string;
  confirm: { status: string; detail: string };
  message: string;
  /** Consecutive server rejections/failures: refresh once, then stop (no request loop). */
  errorStreak: number;
}

export function reviewSessionMarkerPattern(): RegExp {
  return /\[localization-mcp review-session ([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\]/g;
}

export function extractReviewSessionId(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const ids = [...new Set([...text.matchAll(reviewSessionMarkerPattern())].map((m) => m[1]))];
  return ids.length === 1 ? (ids[0] as string) : null;
}

function isReviewUuid(v: unknown): v is string {
  return typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
}

/** Validates a server snapshot (structuredContent of open/update). Unknown shapes are rejected, never guessed. */
export function validateReviewState(value: unknown, expectedSessionId: string | null): { ok: true; state: ReviewServerState } | { ok: false; reason: string } {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || v.kind !== "localization-mcp/review") return { ok: false, reason: "not a review state" };
  if (!isReviewUuid(v.reviewSessionId)) return { ok: false, reason: "missing review session id" };
  if (expectedSessionId !== null && v.reviewSessionId !== expectedSessionId) return { ok: false, reason: "foreign review session" };
  if (typeof v.serverRevision !== "number" || typeof v.appliedRequestRevision !== "number") return { ok: false, reason: "missing revisions" };
  const entries = v.entries;
  const brands = v.brands;
  const selection = v.selection as Record<string, unknown> | undefined;
  const draft = v.draft as Record<string, unknown> | undefined;
  if (!Array.isArray(entries) || !Array.isArray(brands) || !selection || !draft || !Array.isArray(selection.brandIds) || !Array.isArray(selection.tags) || typeof selection.endpoint !== "string") return { ok: false, reason: "incomplete state" };
  const plan = v.plan as Record<string, unknown> | null;
  if (plan !== null && (typeof plan !== "object" || typeof plan.json !== "string" || typeof plan.planId !== "string" || typeof plan.fingerprint !== "string")) return { ok: false, reason: "malformed plan" };
  const repo = (v.repository ?? {}) as Record<string, unknown>;
  const ex = (v.extraction ?? {}) as Record<string, unknown>;
  const sep = (v.separation ?? {}) as Record<string, string>;
  const ds = (v.directSubmission ?? {}) as Record<string, unknown>;
  const sr = (v.sourceReplacement ?? {}) as Record<string, unknown>;
  const mr = (v.manualResponse ?? {}) as Record<string, unknown>;
  const build = (v.build ?? {}) as Record<string, unknown>;
  const rep = (v.replacement ?? null) as Record<string, unknown> | null;
  const op = (v.operation ?? null) as Record<string, unknown> | null;
  return {
    ok: true,
    state: {
      reviewSessionId: v.reviewSessionId,
      serverRevision: v.serverRevision,
      appliedRequestRevision: v.appliedRequestRevision,
      build: [build.version, build.buildId].map(String).join(" · "),
      repository: { name: typeof repo.name === "string" ? repo.name : "", branch: typeof repo.branch === "string" ? repo.branch : null },
      eligibleFiles: Number((v.scope as Record<string, unknown> | undefined)?.eligibleFiles ?? 0),
      extraction: { boundaryOccurrences: Number(ex.boundaryOccurrences ?? 0), selectedOccurrences: Number(ex.selectedOccurrences ?? 0), coverage: typeof ex.coverage === "string" ? ex.coverage : "", partial: ex.partial === true, notInReview: typeof ex.notInReview === "number" ? ex.notInReview : null },
      warnings: Array.isArray(v.warnings) ? v.warnings.map(String) : [],
      draft: { draftId: String(draft.draftId), revision: Number(draft.revision), status: String(draft.status) },
      entries: entries as ReviewServerState["entries"],
      entriesTruncated: v.entriesTruncated === true,
      excluded: Array.isArray(v.excluded) ? (v.excluded as ReviewServerState["excluded"]) : [],
      brands: brands as ReviewServerState["brands"],
      selection: { brandIds: (selection.brandIds as unknown[]).map(String), tags: (selection.tags as unknown[]).map(String), workflowMode: String(selection.workflowMode), endpoint: selection.endpoint },
      defaults: (v.defaults ?? { tags: ["atlas"], endpoint: "", method: "POST" }) as ReviewServerState["defaults"],
      plan: plan as ReviewServerState["plan"],
      planIssues: Array.isArray(v.planIssues) ? v.planIssues.map(String) : [],
      confirmation: (v.confirmation ?? null) as ReviewServerState["confirmation"],
      confirmationHistory: Array.isArray(v.confirmationHistory) ? (v.confirmationHistory as ReviewServerState["confirmationHistory"]) : [],
      separation: sep,
      directSubmissionReasons: Array.isArray(ds.reasons) ? ds.reasons.map(String) : [],
      sourceReplacementReason: typeof sr.reason === "string" ? sr.reason : "",
      directSubmissionEnabled: ds.enabled === true,
      sourceReplacementEnabled: sr.enabled === true,
      manualResponseEnabled: mr.enabled === true,
      manualResponseReason: typeof mr.reason === "string" ? mr.reason : "",
      replacement: rep !== null && typeof rep === "object" && typeof rep.fingerprint === "string" && typeof rep.replacementPlanId === "string" && Array.isArray(rep.files) && Array.isArray(rep.blocked) ? (rep as unknown as ReviewServerState["replacement"]) : null,
      replacementIssues: Array.isArray(v.replacementIssues) ? v.replacementIssues.map(String) : [],
      operation: op !== null && typeof op === "object" && typeof op.operationId === "string" && typeof op.state === "string" && op.remote !== null && typeof op.remote === "object" && op.replacement !== null && typeof op.replacement === "object" ? (op as unknown as ReviewServerState["operation"]) : null,
      operationCount: typeof v.operationCount === "number" ? v.operationCount : 0,
      execution: v.execution !== null && typeof v.execution === "object" && typeof (v.execution as Record<string, unknown>).status === "string" && typeof (v.execution as Record<string, unknown>).message === "string" ? (v.execution as ReviewServerState["execution"]) : null,
      stale: v.stale !== null && typeof v.stale === "object" && Array.isArray((v.stale as Record<string, unknown>).reasons) ? ((v.stale as Record<string, unknown>).reasons as unknown[]).map(String) : null,
    },
  };
}

export function initialReviewState(): ReviewViewState {
  return {
    sessionId: null,
    server: null,
    stateSource: "none",
    checks: { connect: "pending", native: "pending", fallback: "not-needed", readiness: "pending" },
    edits: {},
    queuedEdits: [],
    keep: null,
    brands: [],
    tags: [],
    tagDraft: "",
    tagMessage: "",
    endpoint: "",
    mode: "MANUAL_EXPORT",
    dirty: false,
    refresh: false,
    sentRevision: 0,
    inFlight: null,
    rejectedResults: 0,
    copy: "idle",
    confirm: { status: "idle", detail: "" },
    message: "Connecting to host…",
    errorStreak: 0,
  };
}

function adoptServer(s: ReviewViewState, st: ReviewServerState, source: "native" | "fallback" | null): ReviewViewState {
  const local = s.dirty
    ? {}
    : { brands: [...st.selection.brandIds], tags: [...st.selection.tags], endpoint: st.selection.endpoint, mode: st.selection.workflowMode, keep: null };
  return {
    ...s,
    ...local,
    server: st,
    sessionId: st.reviewSessionId,
    stateSource: source ?? s.stateSource,
    checks: { ...s.checks, readiness: "ready", fallback: source === "fallback" ? "pass" : s.checks.fallback },
    errorStreak: 0,
    message: st.stale ? "STALE: the review's evidence changed. Open a new review from fresh evidence." : st.plan ? "Ready. The JSON below is the server's current payload." : "Ready. " + (st.planIssues[0] ?? ""),
  };
}

export type ReviewEvent =
  | { type: "connected" }
  | { type: "connect-failed"; error: string }
  | { type: "native-result"; params: unknown }
  | { type: "native-timeout" }
  | { type: "fallback-result"; requestedSessionId: string; isError: boolean; structured: unknown }
  | { type: "edit"; candidateId: string; field: "key" | "en"; value: string }
  | { type: "apply-edits" }
  | { type: "discard-edits" }
  | { type: "toggle-candidate"; candidateId: string }
  | { type: "set-brands"; ids: string[] }
  | { type: "tag-draft"; text: string }
  | { type: "set-tags"; tags: string[]; message: string }
  | { type: "endpoint-input"; text: string }
  | { type: "endpoint-reset" }
  | { type: "mode"; mode: string }
  | { type: "request-sent"; revision: number }
  | { type: "server-result"; revision: number; isError: boolean; structured: unknown }
  | { type: "request-failed"; revision: number; error: string }
  | { type: "copy-result"; method: string | null }
  | { type: "confirm-sent" }
  | { type: "confirm-result"; isError: boolean; structured: unknown; error: string | null }
  /** After an execution action: fetch the authoritative server state again (nothing else changes locally). */
  | { type: "refresh" }
  /** Read-only progress poll of the same review (GET in the browser presentation; never a mutation). */
  | { type: "poll-result"; structured: unknown };

/** Arguments of the next localization_update_review request (null when nothing has to be sent). */
export function nextReviewArguments(s: ReviewViewState): Record<string, unknown> | null {
  if (!s.sessionId || !s.server || s.server.stale || s.inFlight || (!s.dirty && !s.refresh) || s.checks.readiness !== "ready") return null;
  const args: Record<string, unknown> = { reviewSessionId: s.sessionId, requestRevision: s.sentRevision + 1 };
  if (!s.dirty) return args;
  if (s.queuedEdits.length) {
    args.edits = s.queuedEdits.map((e) => ({ ...e }));
    args.expectedDraftRevision = s.server.draft.revision;
  }
  if (s.keep) args.keepCandidateIds = [...s.keep];
  args.brandIds = [...s.brands];
  if (s.tags.length) args.tags = [...s.tags];
  args.workflowMode = s.mode;
  args.endpoint = s.endpoint;
  return args;
}

/** The JSON that may be copied: only the server's current payload for exactly the displayed, settled selection. */
export function exportableJson(s: ReviewViewState): string | null {
  const st = s.server;
  if (!st || !st.plan || s.dirty || s.inFlight || s.refresh) return null;
  if (s.keep || s.queuedEdits.length || Object.keys(s.edits).length) return null;
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  if (!same(s.brands, st.selection.brandIds) || !same(s.tags, st.selection.tags) || s.mode !== st.selection.workflowMode || s.endpoint !== st.selection.endpoint) return null;
  return st.plan.json;
}

/** The source diff preview may be shown only for the settled server state (withdrawn while any change is pending). */
export function visibleReplacement(s: ReviewViewState): ReviewServerState["replacement"] {
  const st = s.server;
  if (!st || !st.replacement || st.stale || s.dirty || s.inFlight || s.refresh) return null;
  if (s.keep || s.queuedEdits.length || Object.keys(s.edits).length) return null;
  return st.replacement;
}

/**
 * Display lines for the operation section. Only COMPLETED and a confirmed response are successes; unknown, partial,
 * in-progress and recovery states are spelled out as NOT a success. A confirmed response never claims new creation.
 */
export function operationLines(op: ReviewServerState["operation"]): string[] {
  if (!op) return ["No localization operation has been prepared from this review yet."];
  const verdict =
    op.state === "COMPLETED"
      ? "completed"
      : op.state === "DIRECT_RESPONSE_CONFIRMED"
        ? "API response confirmed every record (created or updated)"
        : op.state === "MANUAL_RESPONSE_CONFIRMED"
          ? "pasted response confirmed every record (owner-provided evidence)"
          : op.state === "REMOTE_OUTCOME_UNKNOWN"
            ? "UNKNOWN remote outcome — NOT a success"
            : op.state === "REMOTE_PARTIAL"
              ? "PARTIAL — NOT a success"
              : op.state === "RECOVERY_REQUIRED"
                ? "RECOVERY REQUIRED — NOT a success"
                : op.state.endsWith("IN_PROGRESS")
                  ? "in progress — NOT a success"
                  : op.terminal
                    ? "ended without success"
                    : "pending";
  return [
    "Operation " + op.operationId + ": " + op.state + " (" + verdict + ")" + (op.currentPlan ? "" : " · for an earlier payload (historical)"),
    "Response status: " + op.remote.outcome + (op.remote.origin === "MANUAL_RESPONSE" ? " (pasted, host-confirmed)" : op.remote.origin === "DIRECT_RESPONSE" ? " (direct)" : "") + " · expected " + op.remote.expected + " · confirmed " + op.remote.confirmed + " · missing/mismatched " + op.remote.missingOrMismatched + " · unresolved " + op.remote.unresolved,
    "Source replacement: " + op.replacement.status + " · " + op.replacement.affectedFiles + " affected file(s) · " + op.replacement.written + " written · " + op.replacement.failed + " failed · " + op.replacement.notAttempted + " not attempted" + (op.recoveryRequired ? " · RECOVERY REQUIRED" : ""),
    ...op.blockers.map((b) => "Blocker: " + b),
  ];
}

/** Selected candidate IDs as displayed (pending local narrowing included). */
export function displayedSelection(s: ReviewViewState): string[] {
  if (s.keep) return [...s.keep];
  return s.server ? s.server.entries.map((e) => e.candidateId) : [];
}

export function reduceReview(s: ReviewViewState, e: ReviewEvent): ReviewViewState {
  const ready = s.checks.readiness === "ready" && s.server !== null;
  const changed = (patch: Partial<ReviewViewState>): ReviewViewState => ({ ...s, ...patch, dirty: true, copy: "idle", confirm: { status: "idle", detail: "" } });
  switch (e.type) {
    case "connected":
      return { ...s, checks: { ...s.checks, connect: "pass" }, message: "Connected. Waiting for the review state…" };
    case "connect-failed":
      return { ...s, checks: { ...s.checks, connect: "fail", readiness: "not-ready" }, message: "Host connection failed: " + e.error };
    case "native-result": {
      if (s.server) return s;
      const p = (e.params ?? {}) as Record<string, unknown>;
      if (p.structuredContent !== undefined && p.isError !== true) {
        const v = validateReviewState(p.structuredContent, null);
        if (v.ok) return adoptServer({ ...s, checks: { ...s.checks, native: "structured" } }, v.state, "native");
        return { ...s, checks: { ...s.checks, native: "unexpected" }, message: "Invalid initial state: " + v.reason };
      }
      const text = Array.isArray(p.content) ? (p.content as Array<Record<string, unknown>>).map((c) => (c && c.type === "text" ? String(c.text) : "")).join("\n") : "";
      const id = extractReviewSessionId(text);
      if (id) return { ...s, sessionId: id, checks: { ...s.checks, native: "text-only", fallback: "pending" }, message: "Initial result without structured state; fetching the review from the server…" };
      return { ...s, checks: { ...s.checks, native: "unexpected" }, message: "The initial result did not identify a review session." };
    }
    case "native-timeout":
      if (s.server || s.sessionId) return s;
      return { ...s, checks: { ...s.checks, native: "timeout", readiness: "not-ready" }, message: "No initial tool result arrived. Reopen the review with localization_open_review." };
    case "poll-result": {
      const v = validateReviewState(e.structured, s.sessionId);
      if (!v.ok || !s.server || v.state.serverRevision < s.server.serverRevision) return { ...s, rejectedResults: s.rejectedResults + 1 };
      return { ...adoptServer(s, v.state, null), sentRevision: Math.max(s.sentRevision, v.state.appliedRequestRevision) };
    }
    case "fallback-result": {
      if (s.server || e.requestedSessionId !== s.sessionId) return { ...s, rejectedResults: s.rejectedResults + 1 };
      if (e.isError) return { ...s, checks: { ...s.checks, fallback: "fail", readiness: "not-ready" }, message: "The review session could not be loaded (expired or unknown)." };
      const v = validateReviewState(e.structured, s.sessionId);
      if (!v.ok) return { ...s, checks: { ...s.checks, fallback: "fail", readiness: "not-ready" }, message: "Invalid review state: " + v.reason };
      return adoptServer({ ...s, sentRevision: Math.max(s.sentRevision, v.state.appliedRequestRevision) }, v.state, "fallback");
    }
    case "edit": {
      if (!ready) return s;
      const entry = s.server?.entries.find((x) => x.candidateId === e.candidateId);
      if (!entry) return s;
      const cur = s.edits[e.candidateId] ?? { key: entry.key ?? "", en: entry.en ?? "" };
      const next = { ...cur, [e.field]: e.value };
      const edits = { ...s.edits };
      if (next.key === (entry.key ?? "") && next.en === (entry.en ?? "")) delete edits[e.candidateId];
      else edits[e.candidateId] = next;
      return { ...s, edits, copy: "idle" };
    }
    case "apply-edits": {
      const ids = Object.keys(s.edits);
      if (!ready || ids.length === 0) return s;
      return changed({ queuedEdits: ids.map((id) => ({ candidateId: id, key: (s.edits[id] as { key: string }).key, en: (s.edits[id] as { en: string }).en })), message: "Validating edits on the server…" });
    }
    case "discard-edits":
      return { ...s, edits: {} };
    case "toggle-candidate": {
      if (!ready || !s.server) return s;
      const boundary = [...s.server.entries.map((x) => x.candidateId), ...s.server.excluded.map((x) => x.candidateId)];
      if (!boundary.includes(e.candidateId)) return s;
      const cur = displayedSelection(s);
      const keep = cur.includes(e.candidateId) ? cur.filter((x) => x !== e.candidateId) : boundary.filter((x) => cur.includes(x) || x === e.candidateId);
      if (keep.length === 0) return { ...s, message: "At least one occurrence must stay selected." };
      return changed({ keep });
    }
    case "set-brands":
      return ready ? changed({ brands: s.server ? s.server.brands.map((b) => b.id).filter((id) => e.ids.includes(id)) : [] }) : s;
    case "tag-draft":
      return ready ? { ...s, tagDraft: e.text } : s;
    case "set-tags":
      return ready ? changed({ tags: e.tags, tagMessage: e.message, tagDraft: e.message ? s.tagDraft : "" }) : s;
    case "endpoint-input":
      return ready ? changed({ endpoint: e.text }) : s;
    case "endpoint-reset":
      return ready && s.server ? changed({ endpoint: s.server.defaults.endpoint }) : s;
    case "mode":
      return ready && (e.mode === "MANUAL_EXPORT" || e.mode === "DIRECT_API_SUBMISSION") ? changed({ mode: e.mode }) : s;
    case "request-sent":
      return { ...s, sentRevision: e.revision, inFlight: { revision: e.revision, edits: s.queuedEdits.map((x) => x.candidateId), values: Object.fromEntries(s.queuedEdits.map((x) => [x.candidateId, { key: x.key, en: x.en }])) }, dirty: false, refresh: false, message: "Validating on the server…" };
    case "server-result": {
      if (!s.inFlight || e.revision !== s.inFlight.revision) return { ...s, rejectedResults: s.rejectedResults + 1 };
      const sent = s.inFlight.edits;
      const base = { ...s, inFlight: null, queuedEdits: s.queuedEdits.filter((x) => !sent.includes(x.candidateId)) };
      if (e.isError) {
        const msg = (e.structured as Record<string, unknown> | null)?.message;
        const streak = s.errorStreak + 1;
        return { ...base, dirty: false, keep: null, errorStreak: streak, message: "Rejected by the server: " + (typeof msg === "string" ? msg : "error") + " — the previous server state stays displayed." + (streak > 1 ? " Automatic refresh stopped; reopen the review." : ""), refresh: streak <= 1 };
      }
      const v = validateReviewState(e.structured, s.sessionId);
      if (!v.ok || v.state.appliedRequestRevision !== e.revision || (s.server && v.state.serverRevision < s.server.serverRevision)) return { ...base, rejectedResults: s.rejectedResults + 1 };
      const edits = { ...s.edits };
      const sentValues = s.inFlight.values ?? {};
      // Only edits whose value is exactly what was validated are settled; anything typed since stays pending.
      for (const id of sent) {
        const now = edits[id];
        const was = sentValues[id];
        if (!now || !was || (now.key === was.key && now.en === was.en)) delete edits[id];
      }
      return adoptServer({ ...base, edits, keep: base.dirty ? base.keep : null }, v.state, null);
    }
    case "request-failed":
      if (!s.inFlight || e.revision !== s.inFlight.revision) return s;
      return { ...s, inFlight: null, errorStreak: s.errorStreak + 1, refresh: s.errorStreak + 1 <= 1, message: "Request failed: " + e.error + (s.errorStreak + 1 > 1 ? " Automatic refresh stopped; reopen the review." : "") };
    case "copy-result":
      return { ...s, copy: e.method ? "copied (" + e.method + ")" : "not copied — select the JSON text manually" };
    case "confirm-sent":
      return { ...s, confirm: { status: "pending", detail: "Waiting for the host confirmation dialog…" } };
    case "refresh":
      return { ...s, refresh: true };
    case "confirm-result": {
      if (e.error) return { ...s, confirm: { status: "error", detail: e.error }, refresh: true };
      const r = (e.structured ?? {}) as Record<string, unknown>;
      return { ...s, confirm: { status: typeof r.outcome === "string" ? r.outcome : e.isError ? "error" : "unknown", detail: typeof r.detail === "string" ? r.detail : "" }, refresh: true };
    }
    default:
      return s;
  }
}

export function reviewCountsLine(st: ReviewServerState | null): string {
  if (!st || !st.plan) return "—";
  const c = st.plan.counts;
  return `${c.logicalKeys} logical key(s) × ${c.brands} brand(s) = ${c.records} records · ${c.languageValues} language values`;
}

/** One short, actionable message for an entry the developer edited into an invalid state (codes stay in the tooltip). */
export function entryProblem(e: { status: string; reasons: Array<{ code: string; detail: string }> }): string | null {
  if (e.status !== "REJECTED" && e.status !== "UNRESOLVED") return null;
  const codes = e.reasons.map((r) => r.code);
  const has = (...c: string[]) => codes.some((x) => c.includes(x));
  if (has("EXISTING_KEY_CONFLICT", "BASELINE_KEY_EVIDENCE", "NAMESPACE_QUALIFIED_CONFLICT", "KEY_PATH_COLLISION")) return "This key already exists in the repository. Choose a different key.";
  if (has("DUPLICATE_NEW_KEY", "KEY_RESERVED_BY_ACTIVE_DRAFT")) return "This key is already used by another entry.";
  if (has("PLACEHOLDER_MISMATCH")) return "The English text must keep the same placeholders as the Turkish text.";
  if (codes.some((c) => c.startsWith("EN_"))) return "Check the English text (empty, too long or invalid characters).";
  if (has("NAMING_RULE_VIOLATION") || codes.some((c) => c.startsWith("KEY_") || c === "EMPTY_KEY")) return "The key does not follow this repository's naming rules.";
  if (has("DYNAMIC_KEY_OVERLAP", "BASELINE_DYNAMIC_KEY_OVERLAP", "CASE_OR_NORMALIZATION_VARIANT", "BASELINE_CASE_OR_NORMALIZATION_VARIANT", "KEY_PATH_PREFIX_LEAF", "NAMESPACE_AMBIGUITY", "POSSIBLE_KEY_USAGE_HEURISTIC")) return "This key may collide with an existing key. Choose a different key.";
  return "This entry could not be validated. Ask the agent to reopen the review.";
}

/** A short explanation of why Send Request is unavailable (internal gate codes stay in the tooltip). */
export function sendBlockedReason(st: Pick<ReviewServerState, "stale" | "plan" | "directSubmissionEnabled" | "directSubmissionReasons" | "selection">): string | null {
  if (st.stale) return "This review is out of date. Ask the agent to open a new review.";
  if (!st.plan) return st.selection.brandIds.length === 0 ? "Select at least one store." : "Fix the highlighted entries first.";
  if (st.directSubmissionEnabled) return null;
  const all = st.directSubmissionReasons.join(" ");
  if (/already running/.test(all)) return "Sending…";
  if (/view, edit and copy only/.test(all)) return "This review link can only view and copy. Ask the agent to open the review again to send.";
  if (/an earlier run was interrupted/.test(all)) return "An earlier Send Request for this repository was interrupted. Nothing is sent until the owner resolves it (localization_inspect_recovery).";
  if (/another Send Request is running for this repository|another localization run holds this repository/.test(all)) return "Another localization run is using this repository. Send Request is available again when it finishes.";
  if (/execution lock cannot be evaluated safely/.test(all)) return "This repository's execution lock needs the owner's inspection (localization_inspect_recovery). Nothing is sent.";
  const blocked = /replacement blocked: (\d+) text/.exec(all);
  if (blocked) return blocked[1] + (blocked[1] === "1" ? " text cannot" : " texts cannot") + " be localized automatically. Untick " + (blocked[1] === "1" ? "it" : "them") + " to send.";
  if (/source writer:|source replacement not available/.test(all)) return "Automatic source localization is not available in this computer's settings. Copy the JSON instead.";
  if (/^P7 |stateDirectory/m.test(all) || st.directSubmissionReasons.some((r) => r.startsWith("P7"))) return "Sending is turned off in this computer's Localization MCP settings. Copy the JSON instead.";
  if (st.directSubmissionReasons.some((r) => r.startsWith("P6"))) return "This API URL is not authorized for sending. Reset it in API settings.";
  if (/sent at most once|already (exported|submitted)/.test(all)) return "This exact payload was already sent or exported; it is never sent twice.";
  return "Sending is not available for this review right now.";
}

/** Headline of an API result: success only for a complete confirmation; partial, unknown and not-sent are spelled out. */
export function apiResultHeadline(r: { origin: "DIRECT" | "MANUAL"; mutationOutcome: string; httpStatus: number | null; confirmed: number | null; expected: number | null; notes: string[] }): { tone: "ok" | "warn" | "bad"; text: string } {
  const http = r.httpStatus === null ? "" : "HTTP " + r.httpStatus + " · ";
  const of = r.confirmed !== null && r.expected !== null ? r.confirmed + " of " + r.expected + " record(s) confirmed" : "";
  if (r.mutationOutcome === "NOT_SENT") return { tone: "bad", text: "Nothing was sent. " + (r.notes[0] ?? "") };
  if (r.mutationOutcome === "CONFIRMED") return { tone: "ok", text: http + (r.origin === "MANUAL" ? "Pasted response confirms all records" : "Success: all records confirmed") + (of ? " (" + of + ")" : "") + "." };
  if (r.mutationOutcome === "PARTIAL") return { tone: "warn", text: http + "Partial — NOT complete: " + (of || "some records unconfirmed") + "." };
  return { tone: "bad", text: http + "Outcome unknown — NOT a success. Check the remote records before doing anything; the request is never repeated automatically." };
}

export const REVIEW_FUNCTIONS = [reviewSessionMarkerPattern, extractReviewSessionId, isReviewUuid, validateReviewState, initialReviewState, adoptServer, nextReviewArguments, exportableJson, visibleReplacement, operationLines, displayedSelection, reduceReview, reviewCountsLine, entryProblem, sendBlockedReason, apiResultHeadline];
