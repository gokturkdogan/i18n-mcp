/**
 * Pure view logic of the synthetic payload export demo (PHASE 03.1).
 *
 * Inlined into the page via Function.prototype.toString() together with the
 * tag functions from src/payload/tags.ts and the brand helpers from
 * probe-logic.ts, so the unit-tested code is the code the view runs. No
 * imports at runtime; only references to functions listed in
 * PAYLOAD_DEMO_FUNCTIONS (plus the inlined tag/brand helpers).
 *
 * The page is NOT authoritative: every payload, count, endpoint assessment
 * and plan fingerprint shown comes from the server (localization_payload_demo_update),
 * correlated by demo session ID and a monotonically increasing revision.
 */

import { addTagsFromInput, removeTag, tagLimits, tagProblem } from "../payload/tags.js";
import { selectAllState, toggleAll, toggleBrand } from "./probe-logic.js";

// NOTE: functions in PAYLOAD_DEMO_FUNCTIONS must not reference these imports (inlining via toString);
// the view script calls the helpers and dispatches their results ("set-brands", "set-tags").

export interface DemoBrand {
  id: string;
  displayName: string;
  tenantId: number;
  storeId: number;
}

export interface DemoEntry {
  key: string;
  tr: string;
  en: string;
}

export interface DemoSessionState {
  demoSessionId: string;
  brands: DemoBrand[];
  entries: DemoEntry[];
  defaultTags: string[];
  defaultEndpoint: string;
  build: string | null;
}

export interface DemoResult {
  revision: number;
  ready: boolean;
  json: string | null;
  sha256: string | null;
  counts: { logicalKeys: number; brands: number; records: number; languageValues: number; tags: number };
  issues: string[];
  endpoint: { status: string; canonical: string | null; reasons: string[]; warnings: string[]; locallyAllowlisted: boolean; isDefault: boolean; approvedForLiveExecution: boolean };
  plan: { fingerprint: string; approvalImpact: string };
  directSubmissionEnabled: boolean;
  directSubmissionReasons: string[];
}

export type WorkflowModeChoice = "MANUAL_EXPORT" | "DIRECT_API_SUBMISSION";

export interface DemoViewState {
  session: DemoSessionState | null;
  sessionId: string | null;
  stateSource: "none" | "native" | "fallback";
  selectedBrands: string[];
  selectedEntries: string[];
  tags: string[];
  tagDraft: string;
  tagMessage: string;
  endpoint: string;
  mode: WorkflowModeChoice;
  dirty: boolean;
  sentRevision: number;
  pending: boolean;
  result: DemoResult | null;
  rejectedResults: number;
  copy: string;
  checks: { connect: string; native: string; fallback: string; correlation: string; readiness: string };
  message: string;
}

export function demoSessionMarkerPattern(): RegExp {
  return /\[localization-mcp payload-demo-session ([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\]/g;
}

/** Exactly one distinct, well-formed session ID in server-written text, else null (fail closed). */
export function extractDemoSessionId(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const found = new Set<string>();
  for (const m of text.matchAll(demoSessionMarkerPattern())) if (m[1]) found.add(m[1]);
  return found.size === 1 ? ([...found][0] ?? null) : null;
}

function isUuid(v: unknown): v is string {
  return typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
}

/** Validates the session part of a server response (open-tool structuredContent or update result `session`). */
export function validateDemoSession(value: unknown): { ok: true; session: DemoSessionState } | { ok: false; reason: string } {
  if (value === null || typeof value !== "object") return { ok: false, reason: "session is not an object" };
  const v = value as Record<string, unknown>;
  if (v.kind !== "localization-mcp/payload-demo" || v.diagnosticOnly !== true) return { ok: false, reason: "unexpected kind or missing diagnosticOnly" };
  if (!isUuid(v.demoSessionId)) return { ok: false, reason: "missing or malformed demoSessionId" };
  if (!Array.isArray(v.brands) || v.brands.length === 0 || !Array.isArray(v.entries) || v.entries.length === 0) return { ok: false, reason: "missing brands or entries" };
  const brands: DemoBrand[] = [];
  for (const b of v.brands as unknown[]) {
    const o = (b ?? {}) as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.displayName !== "string" || !Number.isInteger(o.tenantId) || !Number.isInteger(o.storeId)) return { ok: false, reason: "malformed brand" };
    brands.push({ id: o.id, displayName: o.displayName, tenantId: o.tenantId as number, storeId: o.storeId as number });
  }
  if (new Set(brands.map((b) => b.tenantId + "/" + b.storeId)).size !== brands.length) return { ok: false, reason: "duplicate tenant/store pair" };
  const entries: DemoEntry[] = [];
  for (const e of v.entries as unknown[]) {
    const o = (e ?? {}) as Record<string, unknown>;
    if (typeof o.key !== "string" || typeof o.tr !== "string" || typeof o.en !== "string") return { ok: false, reason: "malformed entry" };
    entries.push({ key: o.key, tr: o.tr, en: o.en });
  }
  const d = (v.defaults ?? {}) as Record<string, unknown>;
  if (!Array.isArray(d.tags) || !(d.tags as unknown[]).every((t) => typeof t === "string") || typeof d.endpoint !== "string") return { ok: false, reason: "malformed defaults" };
  const b = (v.build ?? null) as Record<string, unknown> | null;
  const build = b && typeof b.version === "string" && typeof b.phase === "string" && typeof b.buildId === "string" ? b.version + " · " + b.phase + " · build " + b.buildId : null;
  return { ok: true, session: { demoSessionId: v.demoSessionId, brands, entries, defaultTags: [...(d.tags as string[])], defaultEndpoint: d.endpoint, build } };
}

/** Validates an update result against the session and the revision this view sent. */
export function validateDemoResult(value: unknown, sessionId: string, revision: number): { ok: true; result: DemoResult } | { ok: false; reason: string } {
  if (value === null || typeof value !== "object") return { ok: false, reason: "result is not an object" };
  const v = value as Record<string, unknown>;
  if (v.kind !== "localization-mcp/payload-demo-update") return { ok: false, reason: "unexpected kind" };
  if (v.demoSessionId !== sessionId) return { ok: false, reason: "result belongs to another demo session" };
  if (v.revision !== revision) return { ok: false, reason: "stale revision" };
  if (v.apiRequestSent !== false || v.repositoryModified !== false || v.diagnosticOnly !== true) return { ok: false, reason: "diagnostic safety flags missing" };
  const p = (v.preview ?? {}) as Record<string, unknown>;
  const c = (p.counts ?? {}) as Record<string, unknown>;
  const counts = { logicalKeys: Number(c.logicalKeys), brands: Number(c.brands), records: Number(c.records), languageValues: Number(c.languageValues), tags: Number(c.tags) };
  if (Object.values(counts).some((n) => !Number.isInteger(n) || n < 0)) return { ok: false, reason: "malformed counts" };
  const ready = p.ready === true;
  const json = typeof p.json === "string" ? p.json : null;
  if (ready !== (json !== null)) return { ok: false, reason: "inconsistent readiness" };
  if (ready) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(json as string);
    } catch {
      return { ok: false, reason: "payload is not valid JSON" };
    }
    if (!Array.isArray(parsed) || parsed.length !== counts.records || counts.records !== counts.logicalKeys * counts.brands || counts.languageValues !== counts.records * 2) {
      return { ok: false, reason: "payload and counts disagree" };
    }
  }
  const e = (v.endpoint ?? {}) as Record<string, unknown>;
  const s = (e.syntax ?? {}) as Record<string, unknown>;
  const plan = (v.plan ?? {}) as Record<string, unknown>;
  const direct = (v.directSubmission ?? {}) as Record<string, unknown>;
  if (e.approvedForLiveExecution !== false || direct.enabled !== false) return { ok: false, reason: "execution must be disabled" };
  return {
    ok: true,
    result: {
      revision,
      ready,
      json,
      sha256: typeof p.sha256 === "string" ? p.sha256 : null,
      counts,
      issues: Array.isArray(p.issues) ? (p.issues as unknown[]).map(String) : [],
      endpoint: {
        status: String(s.status),
        canonical: typeof s.canonical === "string" ? s.canonical : null,
        reasons: Array.isArray(s.reasons) ? (s.reasons as unknown[]).map(String) : [],
        warnings: Array.isArray(s.warnings) ? (s.warnings as unknown[]).map(String) : [],
        locallyAllowlisted: e.locallyAllowlisted === true,
        isDefault: e.isDefault === true,
        approvedForLiveExecution: false,
      },
      plan: { fingerprint: String(plan.fingerprint), approvalImpact: String(plan.approvalImpact) },
      directSubmissionEnabled: false,
      directSubmissionReasons: Array.isArray(direct.reasons) ? (direct.reasons as unknown[]).map(String) : [],
    },
  };
}

export function initialDemoState(): DemoViewState {
  return {
    session: null,
    sessionId: null,
    stateSource: "none",
    selectedBrands: [],
    selectedEntries: [],
    tags: [],
    tagDraft: "",
    tagMessage: "",
    endpoint: "",
    mode: "MANUAL_EXPORT",
    dirty: false,
    sentRevision: 0,
    pending: false,
    result: null,
    rejectedResults: 0,
    copy: "idle",
    checks: { connect: "pending", native: "pending", fallback: "not-needed", correlation: "pending", readiness: "pending" },
    message: "Connecting to host…",
  };
}

function withSession(s: DemoViewState, session: DemoSessionState, source: "native" | "fallback"): DemoViewState {
  return {
    ...s,
    session,
    sessionId: session.demoSessionId,
    stateSource: source,
    selectedBrands: [],
    selectedEntries: session.entries.map((e) => e.key),
    tags: [...session.defaultTags],
    endpoint: session.defaultEndpoint,
    dirty: true,
    checks: { ...s.checks, correlation: "pass", readiness: "ready", fallback: source === "fallback" ? "pass" : s.checks.fallback },
    message: "Ready. No brand is selected.",
  };
}

export type DemoEvent =
  | { type: "connected" }
  | { type: "connect-failed"; error: string }
  | { type: "native-result"; params: unknown }
  | { type: "native-timeout" }
  | { type: "fallback-result"; requestedSessionId: string; isError: boolean; structured: unknown }
  | { type: "fallback-failed"; error: string }
  | { type: "set-brands"; ids: string[] }
  | { type: "toggle-entry"; key: string }
  | { type: "tag-draft"; text: string }
  | { type: "set-tags"; tags: string[]; message: string }
  | { type: "endpoint-input"; text: string }
  | { type: "endpoint-reset" }
  | { type: "mode"; mode: WorkflowModeChoice }
  | { type: "request-sent"; revision: number }
  | { type: "server-result"; revision: number; isError: boolean; structured: unknown }
  | { type: "request-failed"; revision: number; error: string }
  | { type: "copy-result"; method: string | null };

/** The arguments the view sends for its next update (only meaningful when `dirty`). */
export function nextUpdateArguments(s: DemoViewState): { demoSessionId: string; revision: number; selectedBrandIds: string[]; selectedEntryKeys: string[]; tags: string[]; endpoint: string; workflowMode: WorkflowModeChoice } | null {
  if (!s.sessionId || !s.dirty || s.checks.readiness !== "ready") return null;
  return { demoSessionId: s.sessionId, revision: s.sentRevision + 1, selectedBrandIds: [...s.selectedBrands], selectedEntryKeys: [...s.selectedEntries], tags: [...s.tags], endpoint: s.endpoint, workflowMode: s.mode };
}

/** Pure state transition. Invalid or out-of-order events leave the state unchanged (or count a rejected result). */
export function reduceDemo(s: DemoViewState, e: DemoEvent): DemoViewState {
  const ready = s.checks.readiness === "ready" && s.session !== null;
  const changed = (patch: Partial<DemoViewState>): DemoViewState => ({ ...s, ...patch, dirty: true, copy: "idle" });
  switch (e.type) {
    case "connected":
      return { ...s, checks: { ...s.checks, connect: "pass" }, message: "Connected. Waiting for the initial tool result…" };
    case "connect-failed":
      return { ...s, checks: { ...s.checks, connect: "fail", readiness: "not-ready" }, message: "Host connection failed: " + e.error };
    case "native-result": {
      if (s.session) return s;
      const p = (e.params ?? {}) as Record<string, unknown>;
      if (p.structuredContent !== undefined && p.isError !== true) {
        const v = validateDemoSession(p.structuredContent);
        if (v.ok) return withSession({ ...s, checks: { ...s.checks, native: "structured" } }, v.session, "native");
        return { ...s, checks: { ...s.checks, native: "unexpected", readiness: "not-ready" }, message: "Invalid initial state: " + v.reason };
      }
      const text = Array.isArray(p.content) ? (p.content as Array<Record<string, unknown>>).map((c) => (c && c.type === "text" ? String(c.text) : "")).join("\n") : "";
      const id = extractDemoSessionId(text);
      if (id) return { ...s, sessionId: id, checks: { ...s.checks, native: "text-only", fallback: "pending" }, message: "Fetching state for this demo session…" };
      return { ...s, checks: { ...s.checks, native: "unexpected", fallback: "unavailable", correlation: "unavailable", readiness: "not-ready" }, message: "No demo session reference in the tool result (fail closed)." };
    }
    case "native-timeout":
      if (s.session || s.checks.native !== "pending") return s;
      return { ...s, checks: { ...s.checks, native: "not-received", fallback: "unavailable", correlation: "unavailable", readiness: "not-ready" }, message: "No tool result was delivered to the view (fail closed)." };
    case "fallback-result": {
      if (s.session || e.requestedSessionId !== s.sessionId) return s;
      const st = e.isError ? null : ((e.structured ?? {}) as Record<string, unknown>).session;
      const v = st ? validateDemoSession(st) : ({ ok: false, reason: "server returned an error" } as const);
      if (v.ok && v.session.demoSessionId === e.requestedSessionId) return withSession(s, v.session, "fallback");
      return { ...s, checks: { ...s.checks, fallback: "fail", correlation: "fail", readiness: "not-ready" }, message: "State fetch failed: " + (v.ok ? "session mismatch" : v.reason) };
    }
    case "fallback-failed":
      if (s.session) return s;
      return { ...s, checks: { ...s.checks, fallback: "fail", readiness: "not-ready" }, message: "State fetch failed: " + e.error };
    case "set-brands": {
      if (!ready) return s;
      const ids = (s.session as DemoSessionState).brands.map((b) => b.id);
      // Only known brands, in registry order, no duplicates (the server re-validates).
      const next = ids.filter((id) => e.ids.includes(id));
      if (next.length === s.selectedBrands.length && next.every((id, i) => id === s.selectedBrands[i])) return s;
      return changed({ selectedBrands: next });
    }
    case "toggle-entry": {
      if (!ready) return s;
      const keys = (s.session as DemoSessionState).entries.map((x) => x.key);
      if (!keys.includes(e.key)) return s;
      const next = s.selectedEntries.includes(e.key) ? s.selectedEntries.filter((k) => k !== e.key) : [...s.selectedEntries, e.key];
      return changed({ selectedEntries: keys.filter((k) => next.includes(k)) });
    }
    case "tag-draft":
      return { ...s, tagDraft: e.text };
    case "set-tags": {
      if (!ready) return s;
      const same = e.tags.length === s.tags.length && e.tags.every((t, i) => t === s.tags[i]);
      if (same) return { ...s, tagMessage: e.message };
      return changed({ tags: [...e.tags], tagDraft: "", tagMessage: e.message });
    }
    case "endpoint-input":
      if (!ready || e.text === s.endpoint) return s;
      return changed({ endpoint: e.text });
    case "endpoint-reset":
      if (!ready || s.endpoint === (s.session as DemoSessionState).defaultEndpoint) return s;
      return changed({ endpoint: (s.session as DemoSessionState).defaultEndpoint });
    case "mode":
      if (!ready || e.mode === s.mode) return s;
      return changed({ mode: e.mode });
    case "request-sent":
      if (e.revision !== s.sentRevision + 1) return s;
      return { ...s, sentRevision: e.revision, dirty: false, pending: true };
    case "server-result": {
      if (!s.sessionId) return s;
      if (e.revision !== s.sentRevision) return { ...s, rejectedResults: s.rejectedResults + 1 };
      const v = e.isError ? ({ ok: false, reason: "server returned an error" } as const) : validateDemoResult(e.structured, s.sessionId, e.revision);
      if (!v.ok) return { ...s, pending: false, rejectedResults: s.rejectedResults + 1, message: "Rejected server result: " + v.reason };
      return { ...s, pending: false, result: v.result, message: v.result.ready ? "Payload generated by the server (revision " + e.revision + ")." : "Payload not ready: " + v.result.issues.join("; ") };
    }
    case "request-failed":
      if (e.revision !== s.sentRevision) return s;
      return { ...s, pending: false, message: "Update failed: " + e.error };
    case "copy-result":
      return { ...s, copy: e.method ? "copied (" + e.method + ")" : "not permitted by host — select the JSON below and copy manually" };
    default:
      return s;
  }
}

/** Summary line for the counts (K × B records, records × 2 values) as reported by the server. */
export function countsLine(r: DemoResult | null, sas: string): string {
  if (!r) return "Select All: " + sas + " · waiting for server…";
  const c = r.counts;
  return "Select All: " + sas + " · keys " + c.logicalKeys + " × brands " + c.brands + " = records " + c.records + " · language values " + c.languageValues + " · tags " + c.tags;
}

/** Every function the demo page inlines (tag helpers and brand helpers are inlined separately, before these). */
export const PAYLOAD_DEMO_FUNCTIONS = [demoSessionMarkerPattern, extractDemoSessionId, isUuid, validateDemoSession, validateDemoResult, initialDemoState, withSession, nextUpdateArguments, reduceDemo, countsLine];
/** Import-free helpers inlined before PAYLOAD_DEMO_FUNCTIONS (shared with the probe and the server-side tag model). */
export const PAYLOAD_DEMO_HELPERS = [selectAllState, toggleBrand, toggleAll, tagLimits, tagProblem, addTagsFromInput, removeTag];
