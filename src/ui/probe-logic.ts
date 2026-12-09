/**
 * Pure logic for the MCP Apps compatibility probe.
 *
 * These functions are used on the server AND serialized into the probe page
 * via Function.prototype.toString(), so the unit-tested code is exactly the
 * code the view runs. Constraints: no imports, no references to module-level
 * values other than the functions listed in PROBE_LOGIC_FUNCTIONS (which are
 * all inlined together into the page).
 */

export interface ProbeBrand {
  id: string;
  displayName: string;
  tenantId: number;
  storeId: number;
}

export interface SyntheticTranslation {
  key: string;
  tr: string;
  en: string;
}

export type SelectAllState = "none" | "partial" | "all";

export function selectAllState(selectedCount: number, total: number): SelectAllState {
  if (selectedCount <= 0) return "none";
  if (selectedCount >= total) return "all";
  return "partial";
}

/** Toggles one brand. Result is always in registry order and contains only known IDs. */
export function toggleBrand(selected: readonly string[], id: string, allIds: readonly string[]): string[] {
  if (!allIds.includes(id)) return allIds.filter((x) => selected.includes(x));
  const next = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
  return allIds.filter((x) => next.includes(x));
}

/** Select All: from none or partial selects all; from all clears all. */
export function toggleAll(selected: readonly string[], allIds: readonly string[]): string[] {
  const allSelected = allIds.every((x) => selected.includes(x));
  return allSelected ? [] : [...allIds];
}

/**
 * Builds the SYNTHETIC diagnostic request body for display only.
 * Brands are identified by internal ID; tenantId/storeId come as a composite
 * pair, never storeId alone. lastModifiedId is 0 (owner decision); tags are developer-entered strings.
 */
export function buildSyntheticPayload(
  brands: readonly ProbeBrand[],
  selectedIds: readonly string[],
  translation: SyntheticTranslation,
): Array<{
  key: string;
  storeId: number;
  tenantId: number;
  lastModifiedId: number;
  tag: string[];
  values: Array<{ value: string; languageCode: string }>;
}> {
  return brands
    .filter((b) => selectedIds.includes(b.id))
    .map((b) => ({
      key: translation.key,
      storeId: b.storeId,
      tenantId: b.tenantId,
      lastModifiedId: 0,
      tag: ["atlas"],
      values: [
        { value: translation.tr, languageCode: "tr" },
        { value: translation.en, languageCode: "en" },
      ],
    }));
}

/**
 * Extracts the probe session ID from server-generated tool-result text.
 * The marker is written by the server (never by the agent); exactly one
 * distinct, well-formed UUID v4 must be present, otherwise null (fail closed).
 */
export function extractProbeSessionId(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const re = /\[localization-mcp probe-session ([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\]/g;
  const found = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) if (m[1]) found.add(m[1]);
  return found.size === 1 ? ([...found][0] ?? null) : null;
}

export type ProbeStateCheck =
  | { ok: true; probeSessionId: string; brands: ProbeBrand[]; translation: SyntheticTranslation; build: string | null }
  | { ok: false; reason: string };

/** Validates a server probe state object (from structuredContent or the state-fetch tool). */
export function validateProbeState(value: unknown): ProbeStateCheck {
  if (value === null || typeof value !== "object") return { ok: false, reason: "state is not an object" };
  const v = value as Record<string, unknown>;
  if (v.kind !== "localization-mcp/app-probe") return { ok: false, reason: "unexpected kind" };
  if (v.diagnosticOnly !== true) return { ok: false, reason: "not marked diagnosticOnly" };
  const id = v.probeSessionId;
  if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) {
    return { ok: false, reason: "missing or malformed probeSessionId" };
  }
  if (!Array.isArray(v.brands) || v.brands.length === 0) return { ok: false, reason: "missing brands" };
  const brands: ProbeBrand[] = [];
  for (const b of v.brands as unknown[]) {
    const o = (b ?? {}) as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.displayName !== "string" || !Number.isInteger(o.tenantId) || !Number.isInteger(o.storeId)) {
      return { ok: false, reason: "malformed brand entry" };
    }
    brands.push({ id: o.id, displayName: o.displayName, tenantId: o.tenantId as number, storeId: o.storeId as number });
  }
  if (new Set(brands.map((b) => b.id)).size !== brands.length) return { ok: false, reason: "duplicate brand id" };
  if (new Set(brands.map((b) => b.tenantId + "/" + b.storeId)).size !== brands.length) return { ok: false, reason: "duplicate tenant/store pair" };
  const t = (v.syntheticTranslation ?? {}) as Record<string, unknown>;
  if (typeof t.key !== "string" || typeof t.tr !== "string" || typeof t.en !== "string") return { ok: false, reason: "malformed translation" };
  const b = (v.build ?? null) as Record<string, unknown> | null;
  const build =
    b && typeof b.version === "string" && typeof b.phase === "string" && typeof b.buildId === "string" ? b.version + " · " + b.phase + " · build " + b.buildId : null;
  return { ok: true, probeSessionId: id, brands, translation: { key: t.key, tr: t.tr, en: t.en }, build };
}

export type NativeResultClass =
  | { channel: "structured"; state: { probeSessionId: string; brands: ProbeBrand[]; translation: SyntheticTranslation; build: string | null } }
  | { channel: "text-only"; probeSessionId: string | null }
  | { channel: "unexpected"; reason: string };

/**
 * Classifies the `ui/notifications/tool-result` params a host delivered.
 * "structured": spec-conformant structuredContent with a valid probe state.
 * "text-only": no usable structuredContent; a session ID may be recoverable
 * from the server-written text marker. "unexpected": anything else.
 */
export function classifyNativeToolResult(params: unknown): NativeResultClass {
  if (params === null || typeof params !== "object") return { channel: "unexpected", reason: "params is not an object" };
  const p = params as Record<string, unknown>;
  if (p.isError === true) return { channel: "unexpected", reason: "tool result is an error" };
  if (p.structuredContent !== undefined) {
    const check = validateProbeState(p.structuredContent);
    if (check.ok) return { channel: "structured", state: { probeSessionId: check.probeSessionId, brands: check.brands, translation: check.translation, build: check.build } };
    return { channel: "unexpected", reason: "structuredContent present but invalid: " + check.reason };
  }
  if (!Array.isArray(p.content)) return { channel: "unexpected", reason: "no structuredContent and no content array" };
  const text = (p.content as unknown[])
    .map((c) => (c && typeof c === "object" && (c as Record<string, unknown>).type === "text" ? String((c as Record<string, unknown>).text) : ""))
    .join("\n");
  return { channel: "text-only", probeSessionId: extractProbeSessionId(text) };
}

export interface ActionSummary {
  probeSessionId: string;
  selectedBrandIds: string[];
  records: number;
  languageValues: number;
  confirmationOutcome: string;
}

/** Validates the structured result of localization_probe_app_action against what the view requested. */
export function validateActionResult(
  value: unknown,
  expectedSessionId: string,
  expectedBrandIds: readonly string[],
): { ok: true; summary: ActionSummary } | { ok: false; reason: string } {
  if (value === null || typeof value !== "object") return { ok: false, reason: "result is not an object" };
  const v = value as Record<string, unknown>;
  if (v.kind !== "localization-mcp/app-probe-action") return { ok: false, reason: "unexpected kind" };
  if (v.probeSessionId !== expectedSessionId) return { ok: false, reason: "result belongs to another probe session" };
  if (v.diagnosticOnly !== true || v.apiRequestSent !== false || v.repositoryModified !== false) {
    return { ok: false, reason: "diagnostic safety flags missing or unexpected" };
  }
  const brands = Array.isArray(v.selectedBrands) ? (v.selectedBrands as Array<Record<string, unknown>>) : null;
  const payload = Array.isArray(v.syntheticPayload) ? (v.syntheticPayload as Array<Record<string, unknown>>) : null;
  const counts = (v.counts ?? {}) as Record<string, unknown>;
  if (!brands || !payload) return { ok: false, reason: "missing selectedBrands or syntheticPayload" };
  const ids = brands.map((b) => b.id);
  if (ids.length !== expectedBrandIds.length || ids.some((id, i) => id !== expectedBrandIds[i])) {
    return { ok: false, reason: "server echoed a different brand selection" };
  }
  if (counts.records !== payload.length || counts.brands !== brands.length || counts.languageValues !== payload.length * 2) {
    return { ok: false, reason: "inconsistent counts" };
  }
  for (const item of payload) {
    const values = Array.isArray(item.values) ? (item.values as Array<Record<string, unknown>>) : [];
    const langs = values.map((x) => x.languageCode).join(",");
    if (langs !== "tr,en") return { ok: false, reason: "payload item without exactly tr and en values" };
  }
  const confirmation = (v.confirmation ?? {}) as Record<string, unknown>;
  return {
    ok: true,
    summary: {
      probeSessionId: expectedSessionId,
      selectedBrandIds: ids as string[],
      records: payload.length,
      languageValues: payload.length * 2,
      confirmationOutcome: typeof confirmation.outcome === "string" ? confirmation.outcome : "unknown",
    },
  };
}

export interface ProbeViewState {
  brands: ProbeBrand[] | null;
  translation: SyntheticTranslation | null;
  probeSessionId: string | null;
  stateBuild: string | null;
  stateSource: "none" | "native" | "fallback";
  selected: string[];
  running: boolean;
  runSeq: number;
  runSelection: string[];
  requestConfirmation: boolean;
  lastResult: { ok: boolean; selection: string[]; text: string } | null;
  resultStale: boolean;
  checks: {
    connect: "pending" | "pass" | "fail";
    native: "pending" | "structured" | "text-only" | "unexpected" | "not-received";
    fallback: "not-needed" | "pending" | "pass" | "fail" | "unavailable";
    correlation: "pending" | "pass" | "fail" | "unavailable";
    readiness: "pending" | "ready" | "not-ready";
    checkbox: "pending" | "pass";
    serverCall: "pending" | "pass" | "fail";
    confirmation: string;
  };
  message: string;
}

export type ProbeViewEvent =
  | { type: "connected" }
  | { type: "connect-failed"; error: string }
  | { type: "native-result"; params: unknown }
  | { type: "native-timeout" }
  | { type: "fallback-started" }
  | { type: "fallback-result"; requestedSessionId: string; isError: boolean; structured: unknown }
  | { type: "fallback-failed"; error: string }
  | { type: "toggle"; id: string }
  | { type: "toggle-all" }
  | { type: "run-started"; requestConfirmation: boolean }
  | { type: "run-finished"; seq: number; isError: boolean; structured: unknown }
  | { type: "run-failed"; seq: number; error: string };

export function initialViewState(): ProbeViewState {
  return {
    brands: null,
    translation: null,
    probeSessionId: null,
    stateBuild: null,
    stateSource: "none",
    selected: [],
    running: false,
    runSeq: 0,
    runSelection: [],
    requestConfirmation: false,
    lastResult: null,
    resultStale: false,
    checks: {
      connect: "pending",
      native: "pending",
      fallback: "not-needed",
      correlation: "pending",
      readiness: "pending",
      checkbox: "pending",
      serverCall: "pending",
      confirmation: "not requested",
    },
    message: "Connecting to host…",
  };
}

export function canRun(s: ProbeViewState): boolean {
  return s.checks.readiness === "ready" && s.probeSessionId !== null && !s.running && s.selected.length > 0;
}

/** Pure state transition for every probe view event. Unknown or invalid events leave state unchanged. */
export function reduceProbeView(s: ProbeViewState, e: ProbeViewEvent): ProbeViewState {
  const checks = { ...s.checks };
  const ids = s.brands ? s.brands.map((b) => b.id) : [];
  switch (e.type) {
    case "connected":
      checks.connect = "pass";
      return { ...s, checks, message: "Connected. Waiting for the initial tool result…" };
    case "connect-failed":
      checks.connect = "fail";
      checks.readiness = "not-ready";
      return { ...s, checks, message: "Host connection failed: " + e.error };
    case "native-result": {
      const c = classifyNativeToolResult(e.params);
      checks.native = c.channel;
      if (s.brands) return { ...s, checks };
      if (c.channel === "structured") {
        checks.fallback = "not-needed";
        checks.correlation = "pass";
        checks.readiness = "ready";
        return { ...s, checks, brands: c.state.brands, translation: c.state.translation, probeSessionId: c.state.probeSessionId, stateBuild: c.state.build, stateSource: "native", message: "Ready (state from native tool result)." };
      }
      if (c.channel === "text-only" && c.probeSessionId) {
        checks.fallback = "pending";
        checks.correlation = "pending";
        return { ...s, checks, probeSessionId: c.probeSessionId, message: "Native result had no structuredContent; fetching state for this probe session…" };
      }
      checks.fallback = "unavailable";
      checks.correlation = "unavailable";
      checks.readiness = "not-ready";
      return { ...s, checks, message: c.channel === "unexpected" ? "Unexpected tool result: " + c.reason : "No probe session reference in the tool result; cannot correlate (fail closed)." };
    }
    case "native-timeout":
      if (checks.native !== "pending" || s.brands) return s;
      checks.native = "not-received";
      checks.fallback = "unavailable";
      checks.correlation = "unavailable";
      checks.readiness = "not-ready";
      return { ...s, checks, message: "No tool result was delivered to the view; no session reference to correlate (fail closed)." };
    case "fallback-started":
      checks.fallback = "pending";
      return { ...s, checks };
    case "fallback-result": {
      if (s.brands || e.requestedSessionId !== s.probeSessionId) return s;
      const v = e.isError ? ({ ok: false, reason: "server returned an error" } as const) : validateProbeState(e.structured);
      if (v.ok && v.probeSessionId === e.requestedSessionId) {
        checks.fallback = "pass";
        checks.correlation = "pass";
        checks.readiness = "ready";
        return { ...s, checks, brands: v.brands, translation: v.translation, stateBuild: v.build, stateSource: "fallback", message: "Ready (state fetched for this probe session)." };
      }
      checks.fallback = "fail";
      checks.correlation = "fail";
      checks.readiness = "not-ready";
      return { ...s, checks, message: "State fetch failed: " + (v.ok ? "session mismatch" : v.reason) };
    }
    case "fallback-failed":
      if (s.brands) return s;
      checks.fallback = "fail";
      checks.readiness = "not-ready";
      return { ...s, checks, message: "State fetch failed: " + e.error };
    case "toggle":
    case "toggle-all": {
      if (!s.brands || s.running) return s;
      if (e.type === "toggle" && !ids.includes(e.id)) return s;
      const selected = e.type === "toggle" ? toggleBrand(s.selected, e.id, ids) : toggleAll(s.selected, ids);
      checks.checkbox = "pass";
      return { ...s, checks, selected, resultStale: s.lastResult !== null };
    }
    case "run-started":
      if (!canRun(s)) return s;
      if (e.requestConfirmation) checks.confirmation = "waiting";
      return { ...s, checks, running: true, runSeq: s.runSeq + 1, runSelection: [...s.selected], requestConfirmation: e.requestConfirmation, message: "Running…" };
    case "run-finished": {
      if (!s.running || e.seq !== s.runSeq) return s;
      const v = e.isError
        ? ({ ok: false, reason: "server returned an error" } as const)
        : validateActionResult(e.structured, s.probeSessionId ?? "", s.runSelection);
      checks.serverCall = v.ok ? "pass" : "fail";
      if (s.requestConfirmation) checks.confirmation = v.ok ? v.summary.confirmationOutcome : "unknown";
      return {
        ...s,
        checks,
        running: false,
        resultStale: false,
        lastResult: { ok: v.ok, selection: [...s.runSelection], text: v.ok ? JSON.stringify(e.structured, null, 2) : "Rejected result: " + v.reason },
        message: v.ok ? "Diagnostic action completed." : "Diagnostic action returned an invalid result.",
      };
    }
    case "run-failed":
      if (!s.running || e.seq !== s.runSeq) return s;
      checks.serverCall = "fail";
      if (s.requestConfirmation) checks.confirmation = "unknown";
      return { ...s, checks, running: false, lastResult: { ok: false, selection: [...s.runSelection], text: "Call failed: " + e.error }, message: "Diagnostic action failed." };
    default:
      return s;
  }
}

/** Every function the page inlines, in dependency-safe order. */
export const PROBE_LOGIC_FUNCTIONS = [
  selectAllState,
  toggleBrand,
  toggleAll,
  buildSyntheticPayload,
  extractProbeSessionId,
  validateProbeState,
  classifyNativeToolResult,
  validateActionResult,
  initialViewState,
  canRun,
  reduceProbeView,
];
