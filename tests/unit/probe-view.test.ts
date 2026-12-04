import { describe, expect, it } from "vitest";
import { DIAGNOSTIC_BRANDS, DIAGNOSTIC_NOTICE, SYNTHETIC_TRANSLATION } from "../../src/diagnostics/brand-fixture.js";
import {
  buildSyntheticPayload,
  canRun,
  classifyNativeToolResult,
  extractProbeSessionId,
  initialViewState,
  reduceProbeView,
  validateActionResult,
  validateProbeState,
  type ProbeViewEvent,
  type ProbeViewState,
} from "../../src/ui/probe-logic.js";

const SID = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";
const OTHER = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const ALL = DIAGNOSTIC_BRANDS.map((b) => b.id);

const probeState = (id = SID) => ({
  kind: "localization-mcp/app-probe",
  diagnosticOnly: true,
  notice: DIAGNOSTIC_NOTICE,
  probeSessionId: id,
  brands: DIAGNOSTIC_BRANDS.map((b) => ({ ...b })),
  syntheticTranslation: { ...SYNTHETIC_TRANSLATION },
  build: { version: "0.1.1", phase: "PHASE 01.1", buildId: "abcdef012345" },
});

function actionResult(selected: string[], id = SID, overrides: Record<string, unknown> = {}) {
  const payload = buildSyntheticPayload(DIAGNOSTIC_BRANDS, selected, SYNTHETIC_TRANSLATION);
  return {
    kind: "localization-mcp/app-probe-action",
    probeSessionId: id,
    diagnosticOnly: true,
    apiRequestSent: false,
    repositoryModified: false,
    selectedBrands: DIAGNOSTIC_BRANDS.filter((b) => selected.includes(b.id)),
    counts: { brands: selected.length, keys: 1, records: payload.length, languageValues: payload.length * 2 },
    syntheticPayload: payload,
    confirmation: { outcome: "not-requested" },
    ...overrides,
  };
}

function run(events: ProbeViewEvent[], start: ProbeViewState = initialViewState()): ProbeViewState {
  return events.reduce(reduceProbeView, start);
}

const ready = () => run([{ type: "connected" }, { type: "native-result", params: { content: [{ type: "text", text: "x" }], structuredContent: probeState() } }]);

describe("native initial tool result classification (FIX-001)", () => {
  it("accepts spec-conformant structuredContent", () => {
    const c = classifyNativeToolResult({ content: [], structuredContent: probeState() });
    expect(c.channel).toBe("structured");
  });

  it("recognises Cursor-style text-only delivery and recovers the server-written session marker", () => {
    const params = { content: [{ type: "text", text: `Localization MCP …\n[localization-mcp probe-session ${SID}]\n[structuredContent sent separately: kind]` }] };
    expect(classifyNativeToolResult(params)).toEqual({ channel: "text-only", probeSessionId: SID });
  });

  it("fails closed on missing, ambiguous or malformed markers", () => {
    expect(extractProbeSessionId("no marker")).toBeNull();
    expect(extractProbeSessionId(`[localization-mcp probe-session ${SID}] [localization-mcp probe-session ${OTHER}]`)).toBeNull();
    expect(extractProbeSessionId("[localization-mcp probe-session not-a-uuid]")).toBeNull();
    expect(extractProbeSessionId(42)).toBeNull();
    expect(extractProbeSessionId(`[localization-mcp probe-session ${SID}]\n[localization-mcp probe-session ${SID}]`)).toBe(SID);
  });

  it("reports malformed results as unexpected, never as delivered state", () => {
    expect(classifyNativeToolResult(null).channel).toBe("unexpected");
    expect(classifyNativeToolResult({ isError: true, content: [] }).channel).toBe("unexpected");
    expect(classifyNativeToolResult({ structuredContent: { kind: "other" } }).channel).toBe("unexpected");
    expect(classifyNativeToolResult({ structuredContent: { ...probeState(), probeSessionId: "x" } }).channel).toBe("unexpected");
    expect(classifyNativeToolResult({}).channel).toBe("unexpected");
  });

  it("validates probe state structure", () => {
    expect(validateProbeState(probeState()).ok).toBe(true);
    const dupPair = { ...probeState(), brands: [DIAGNOSTIC_BRANDS[0], { ...DIAGNOSTIC_BRANDS[1], tenantId: 1, storeId: 1 }] };
    expect(validateProbeState(dupPair)).toMatchObject({ ok: false, reason: "duplicate tenant/store pair" });
    expect(validateProbeState({ ...probeState(), diagnosticOnly: false }).ok).toBe(false);
  });
});

describe("view state machine: readiness and correlation (FIX-001)", () => {
  it("structured delivery makes the view ready without a fallback", () => {
    const s = ready();
    expect(s.checks).toMatchObject({ native: "structured", fallback: "not-needed", correlation: "pass", readiness: "ready" });
    expect(s.stateSource).toBe("native");
    expect(s.stateBuild).toBe("0.1.1 · PHASE 01.1 · build abcdef012345");
  });

  it("text-only delivery triggers a fallback that is accepted only for the requested session", () => {
    let s = run([{ type: "connected" }, { type: "native-result", params: { content: [{ type: "text", text: `[localization-mcp probe-session ${SID}]` }] } }]);
    expect(s.checks).toMatchObject({ native: "text-only", fallback: "pending", readiness: "pending" });
    expect(s.probeSessionId).toBe(SID);
    // A response for a different request is ignored.
    expect(reduceProbeView(s, { type: "fallback-result", requestedSessionId: OTHER, isError: false, structured: probeState(OTHER) })).toBe(s);
    // A response carrying another session's state fails closed.
    const mismatch = reduceProbeView(s, { type: "fallback-result", requestedSessionId: SID, isError: false, structured: probeState(OTHER) });
    expect(mismatch.checks).toMatchObject({ fallback: "fail", correlation: "fail", readiness: "not-ready" });
    s = reduceProbeView(s, { type: "fallback-result", requestedSessionId: SID, isError: false, structured: probeState() });
    expect(s.checks).toMatchObject({ native: "text-only", fallback: "pass", correlation: "pass", readiness: "ready" });
    expect(s.stateSource).toBe("fallback");
  });

  it("a fallback server error fails closed", () => {
    const s = run([
      { type: "native-result", params: { content: [{ type: "text", text: `[localization-mcp probe-session ${SID}]` }] } },
      { type: "fallback-result", requestedSessionId: SID, isError: true, structured: undefined },
    ]);
    expect(s.checks).toMatchObject({ fallback: "fail", readiness: "not-ready" });
    expect(canRun({ ...s, selected: ["beymen"] })).toBe(false);
  });

  it("no delivery within the wait period is NOT RECEIVED (not a definitive host failure) and fails closed", () => {
    const s = run([{ type: "connected" }, { type: "native-timeout" }]);
    expect(s.checks).toMatchObject({ native: "not-received", fallback: "unavailable", correlation: "unavailable", readiness: "not-ready" });
    // A late delivery is still recorded and can make the view ready.
    const late = reduceProbeView(s, { type: "native-result", params: { structuredContent: probeState() } });
    expect(late.checks.native).toBe("structured");
  });

  it("text without a session marker cannot be correlated", () => {
    const s = run([{ type: "native-result", params: { content: [{ type: "text", text: "plain text" }] } }]);
    expect(s.checks).toMatchObject({ native: "text-only", correlation: "unavailable", readiness: "not-ready" });
  });
});

describe("view state machine: selection, actions and results (FIX-008)", () => {
  it("starts with zero brands and cannot run", () => {
    const s = ready();
    expect(s.selected).toEqual([]);
    expect(canRun(s)).toBe(false);
  });

  it("ignores selection before state is loaded and unknown brand IDs", () => {
    expect(reduceProbeView(initialViewState(), { type: "toggle", id: "beymen" }).selected).toEqual([]);
    expect(reduceProbeView(ready(), { type: "toggle", id: "acme" }).selected).toEqual([]);
  });

  it.each([
    ["one brand", ["network"]],
    ["Beymen and Divarese", ["beymen", "divarese"]],
    ["all five", ALL],
  ])("runs and validates a result for %s", (_label, selection) => {
    let s = ready();
    for (const id of selection) s = reduceProbeView(s, { type: "toggle", id });
    expect(s.selected).toEqual(ALL.filter((id) => selection.includes(id)));
    s = reduceProbeView(s, { type: "run-started", requestConfirmation: false });
    expect(s.running).toBe(true);
    s = reduceProbeView(s, { type: "run-finished", seq: s.runSeq, isError: false, structured: actionResult(s.runSelection) });
    expect(s.checks.serverCall).toBe("pass");
    expect(s.lastResult?.ok).toBe(true);
  });

  it("Select All on, off and partial", () => {
    let s = reduceProbeView(ready(), { type: "toggle", id: "beymen" });
    s = reduceProbeView(s, { type: "toggle-all" });
    expect(s.selected).toEqual(ALL);
    s = reduceProbeView(s, { type: "toggle-all" });
    expect(s.selected).toEqual([]);
  });

  it("locks selection while a run is pending and blocks duplicate concurrent runs", () => {
    let s = reduceProbeView(ready(), { type: "toggle", id: "beymen" });
    s = reduceProbeView(s, { type: "run-started", requestConfirmation: false });
    const seq = s.runSeq;
    expect(reduceProbeView(s, { type: "toggle", id: "divarese" })).toBe(s);
    expect(reduceProbeView(s, { type: "toggle-all" })).toBe(s);
    expect(reduceProbeView(s, { type: "run-started", requestConfirmation: false })).toBe(s);
    // A stale completion for an older sequence is ignored.
    expect(reduceProbeView(s, { type: "run-finished", seq: seq - 1, isError: false, structured: actionResult(["beymen"]) })).toBe(s);
  });

  it("marks a displayed result as stale when the selection changes, and repeated runs work", () => {
    let s = reduceProbeView(ready(), { type: "toggle", id: "beymen" });
    s = reduceProbeView(s, { type: "run-started", requestConfirmation: false });
    s = reduceProbeView(s, { type: "run-finished", seq: s.runSeq, isError: false, structured: actionResult(["beymen"]) });
    s = reduceProbeView(s, { type: "toggle", id: "divarese" });
    expect(s.resultStale).toBe(true);
    s = reduceProbeView(s, { type: "run-started", requestConfirmation: false });
    s = reduceProbeView(s, { type: "run-finished", seq: s.runSeq, isError: false, structured: actionResult(["beymen", "divarese"]) });
    expect(s.resultStale).toBe(false);
    expect(s.runSeq).toBe(2);
  });

  it("rejects malformed, mismatched or unsafe server results", () => {
    const base = () => {
      const s = reduceProbeView(ready(), { type: "toggle", id: "beymen" });
      return reduceProbeView(s, { type: "run-started", requestConfirmation: true });
    };
    const cases: unknown[] = [
      { kind: "something-else" },
      actionResult(["beymen"], OTHER),
      actionResult(["divarese"]),
      actionResult(["beymen"], SID, { apiRequestSent: true }),
      actionResult(["beymen"], SID, { counts: { brands: 1, keys: 1, records: 2, languageValues: 4 } }),
      actionResult(["beymen"], SID, { syntheticPayload: [{ values: [{ languageCode: "tr" }] }] }),
      null,
    ];
    for (const structured of cases) {
      const s = base();
      const done = reduceProbeView(s, { type: "run-finished", seq: s.runSeq, isError: false, structured });
      expect(done.checks.serverCall, JSON.stringify(structured)).toBe("fail");
      expect(done.lastResult?.ok).toBe(false);
      expect(done.checks.confirmation).toBe("unknown");
    }
    const s = base();
    expect(reduceProbeView(s, { type: "run-failed", seq: s.runSeq, error: "boom" }).checks.serverCall).toBe("fail");
  });

  it("displays the confirmation outcome reported by the server", () => {
    let s = reduceProbeView(ready(), { type: "toggle", id: "beymen" });
    s = reduceProbeView(s, { type: "run-started", requestConfirmation: true });
    expect(s.checks.confirmation).toBe("waiting");
    s = reduceProbeView(s, { type: "run-finished", seq: s.runSeq, isError: false, structured: actionResult(["beymen"], SID, { confirmation: { outcome: "declined" } }) });
    expect(s.checks.confirmation).toBe("declined");
  });

  it("validateActionResult checks tr/en values and counts for Beymen + Divarese", () => {
    const v = validateActionResult(actionResult(["beymen", "divarese"]), SID, ["beymen", "divarese"]);
    expect(v).toMatchObject({ ok: true, summary: { records: 2, languageValues: 4 } });
  });
});
