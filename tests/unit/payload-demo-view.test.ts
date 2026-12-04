import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { BRANDS } from "../../src/brands/registry.js";
import { buildBulkUpsertPayload } from "../../src/payload/builder.js";
import { addTagsFromInput, removeTag } from "../../src/payload/tags.js";
import { buildPayloadDemoHtml } from "../../src/ui/payload-demo-html.js";
import { PAYLOAD_DEMO_VIEW_SCRIPT } from "../../src/ui/payload-demo-view.js";
import {
  extractDemoSessionId,
  initialDemoState,
  nextUpdateArguments,
  PAYLOAD_DEMO_FUNCTIONS,
  PAYLOAD_DEMO_HELPERS,
  reduceDemo,
  validateDemoResult,
  type DemoEvent,
  type DemoViewState,
} from "../../src/ui/payload-demo-logic.js";
import { selectAllState, toggleAll, toggleBrand } from "../../src/ui/probe-logic.js";
import { makeTempDir } from "../helpers/temp-repo.js";

const SID = "11111111-2222-4333-8444-555555555555";
const OTHER = "99999999-2222-4333-8444-555555555555";
const DEFAULT_ENDPOINT = "http://test.internal.api.beymen.com/localization-api/api/Localization/bulkupsert";
const ENTRIES = [
  { key: "diagnosticDiscoverKey", tr: "Keşfet", en: "Discover" },
  { key: "diagnosticFreeShippingKey", tr: "Ücretsiz Kargo", en: "Free Shipping" },
];

function session(id = SID) {
  return {
    kind: "localization-mcp/payload-demo",
    diagnosticOnly: true,
    demoSessionId: id,
    brands: BRANDS.map((b) => ({ ...b })),
    entries: ENTRIES,
    defaults: { tags: ["atlas"], endpoint: DEFAULT_ENDPOINT, workflowMode: "MANUAL_EXPORT" },
    build: { version: "0.3.1", phase: "PHASE 03.1", buildId: "abcdefabcdef" },
  };
}

/** Server-shaped update result built with the REAL builder (mirrors localization_payload_demo_update). */
function serverResult(s: DemoViewState, revision: number, id = SID, extra: Record<string, unknown> = {}) {
  const r = buildBulkUpsertPayload({ entries: ENTRIES.filter((e) => s.selectedEntries.includes(e.key)), brandIds: s.selectedBrands, tags: s.tags });
  return {
    kind: "localization-mcp/payload-demo-update",
    demoSessionId: id,
    revision,
    diagnosticOnly: true,
    apiRequestSent: false,
    repositoryModified: false,
    preview: r.ok
      ? { ready: true, json: r.json, sha256: r.sha256, counts: r.counts, issues: [] }
      : { ready: false, json: null, sha256: null, counts: { logicalKeys: 0, brands: 0, records: 0, languageValues: 0, tags: 0 }, issues: r.issues.map((i) => i.code) },
    endpoint: { syntax: { status: s.endpoint ? "VALID_SYNTAX" : "EMPTY", canonical: s.endpoint || undefined, warnings: [] }, locallyAllowlisted: s.endpoint === DEFAULT_ENDPOINT, isDefault: s.endpoint === DEFAULT_ENDPOINT, approvedForLiveExecution: false },
    plan: { fingerprint: "f".repeat(64), approvalImpact: "INVALIDATED" },
    directSubmission: { enabled: false, reasons: ["not implemented"] },
    ...extra,
  };
}

function readyState(): DemoViewState {
  let s = reduceDemo(initialDemoState(), { type: "connected" });
  s = reduceDemo(s, { type: "native-result", params: { structuredContent: session() } });
  return s;
}

/** Sends the pending update and applies the server answer (like the view script does). */
function roundTrip(s: DemoViewState): DemoViewState {
  const args = nextUpdateArguments(s);
  if (!args) return s;
  let next = reduceDemo(s, { type: "request-sent", revision: args.revision });
  next = reduceDemo(next, { type: "server-result", revision: args.revision, isError: false, structured: serverResult(next, args.revision) });
  return next;
}

describe("PHASE 03.1 payload demo view state (REQ-UI-002/003)", () => {
  it("starts with no brand selected, default tag atlas, default endpoint, manual export; state comes from the server", () => {
    const s = readyState();
    expect(s).toMatchObject({ selectedBrands: [], tags: ["atlas"], endpoint: DEFAULT_ENDPOINT, mode: "MANUAL_EXPORT", stateSource: "native", dirty: true });
    expect(s.selectedEntries).toEqual(ENTRIES.map((e) => e.key));
    const first = roundTrip(s);
    expect(first.result).toMatchObject({ ready: false });
    expect(first.result?.issues).toContain("NO_BRANDS");
  });

  it("Select All tri-state, partial selection and regeneration with exact counts", () => {
    let s = readyState();
    const ids = BRANDS.map((b) => b.id);
    s = roundTrip(reduceDemo(s, { type: "set-brands", ids: toggleBrand(s.selectedBrands, "network", ids) }));
    expect(selectAllState(s.selectedBrands.length, 5)).toBe("partial");
    expect(s.result?.counts).toMatchObject({ logicalKeys: 2, brands: 1, records: 2, languageValues: 4 });
    s = roundTrip(reduceDemo(s, { type: "set-brands", ids: toggleAll(s.selectedBrands, ids) }));
    expect(selectAllState(s.selectedBrands.length, 5)).toBe("all");
    expect(s.result?.counts).toMatchObject({ records: 10, languageValues: 20 });
    s = roundTrip(reduceDemo(s, { type: "toggle-entry", key: "diagnosticFreeShippingKey" }));
    expect(s.result?.counts).toMatchObject({ logicalKeys: 1, records: 5, languageValues: 10 });
    s = roundTrip(reduceDemo(s, { type: "set-brands", ids: toggleAll(s.selectedBrands, ids) }));
    expect(s.selectedBrands).toEqual([]);
    expect(reduceDemo(s, { type: "set-brands", ids: ["acme", "beymen", "beymen"] }).selectedBrands).toEqual(["beymen"]);
  });

  it("adding and removing tags regenerates the payload; every record carries the complete tag array", () => {
    let s = roundTrip(reduceDemo(readyState(), { type: "set-brands", ids: ["beymen", "divarese"] }));
    const added = addTagsFromInput(s.tags, "cop_locales, Checkout-V2");
    s = roundTrip(reduceDemo(s, { type: "set-tags", tags: added.tags, message: "" }));
    const payload = JSON.parse(s.result?.json as string) as Array<{ tag: string[]; tenantId: number; storeId: number }>;
    expect(payload.map((p) => p.tag)).toEqual(Array(4).fill(["atlas", "cop_locales", "Checkout-V2"]));
    expect(payload.map((p) => `${p.tenantId}/${p.storeId}`)).toEqual(["1/1", "2/1", "1/1", "2/1"]);
    s = roundTrip(reduceDemo(s, { type: "set-tags", tags: removeTag(removeTag(removeTag(s.tags, "atlas"), "cop_locales"), "Checkout-V2"), message: "" }));
    expect(s.result).toMatchObject({ ready: false });
    expect(s.result?.issues).toContain("INVALID_TAGS");
  });

  it("endpoint edits and reset mark the plan dirty but the server body stays identical", () => {
    let s = roundTrip(reduceDemo(readyState(), { type: "set-brands", ids: ["beymen"] }));
    const body = s.result?.json;
    s = reduceDemo(s, { type: "endpoint-input", text: "https://other.example.invalid/x" });
    expect(s.dirty).toBe(true);
    s = roundTrip(s);
    expect(s.result?.json).toBe(body);
    s = reduceDemo(s, { type: "endpoint-reset" });
    expect(s.endpoint).toBe(DEFAULT_ENDPOINT);
    s = roundTrip(reduceDemo(s, { type: "endpoint-input", text: "" }));
    expect(s.result?.endpoint.status).toBe("EMPTY");
    expect(s.result?.ready).toBe(true); // manual export needs no endpoint
    expect(reduceDemo(s, { type: "mode", mode: "DIRECT_API_SUBMISSION" }).dirty).toBe(true);
  });

  it("rejects stale revisions, foreign sessions and results claiming execution", () => {
    let s = readyState();
    s = reduceDemo(s, { type: "set-brands", ids: ["beymen"] });
    const a1 = nextUpdateArguments(s);
    s = reduceDemo(s, { type: "request-sent", revision: a1?.revision as number });
    s = reduceDemo(s, { type: "set-brands", ids: ["beymen", "network"] });
    const a2 = nextUpdateArguments(s);
    s = reduceDemo(s, { type: "request-sent", revision: a2?.revision as number });
    // The older answer arrives late: rejected, the newer one is applied.
    s = reduceDemo(s, { type: "server-result", revision: a1?.revision as number, isError: false, structured: serverResult({ ...s, selectedBrands: ["beymen"] }, a1?.revision as number) });
    expect(s.result).toBeNull();
    expect(s.rejectedResults).toBe(1);
    s = reduceDemo(s, { type: "server-result", revision: a2?.revision as number, isError: false, structured: serverResult(s, a2?.revision as number, OTHER) });
    expect(s.result).toBeNull();
    expect(s.message).toMatch(/another demo session/);
    expect(validateDemoResult(serverResult(s, 2, SID, { apiRequestSent: true }), SID, 2)).toMatchObject({ ok: false });
    expect(validateDemoResult(serverResult(s, 2, SID, { directSubmission: { enabled: true } }), SID, 2)).toMatchObject({ ok: false });
    const lying = serverResult(s, 2);
    (lying.preview as { counts: { records: number } }).counts.records = 99;
    expect(validateDemoResult(lying, SID, 2)).toMatchObject({ ok: false, reason: "payload and counts disagree" });
  });

  it("fallback correlation via the server-written marker; fail closed without it; honest copy status", () => {
    const text = `x\n[localization-mcp payload-demo-session ${SID}]`;
    expect(extractDemoSessionId(text)).toBe(SID);
    expect(extractDemoSessionId(`${text}\n[localization-mcp payload-demo-session ${OTHER}]`)).toBeNull();
    let s = reduceDemo(initialDemoState(), { type: "native-result", params: { content: [{ type: "text", text }] } });
    expect(s).toMatchObject({ sessionId: SID, checks: { native: "text-only", fallback: "pending" } });
    expect(reduceDemo(s, { type: "fallback-result", requestedSessionId: OTHER, isError: false, structured: { session: session(OTHER) } }).session).toBeNull();
    s = reduceDemo(s, { type: "fallback-result", requestedSessionId: SID, isError: false, structured: { session: session() } });
    expect(s).toMatchObject({ stateSource: "fallback", checks: { readiness: "ready", correlation: "pass" } });
    expect(reduceDemo(initialDemoState(), { type: "native-result", params: { content: [{ type: "text", text: "no marker" }] } }).checks.readiness).toBe("not-ready");
    expect(reduceDemo(s, { type: "copy-result", method: null }).copy).toMatch(/not permitted/);
    expect(reduceDemo(s, { type: "copy-result", method: "clipboard API" }).copy).toBe("copied (clipboard API)");
  });

  it("ignores interaction before the server state is loaded", () => {
    const s = initialDemoState();
    for (const e of [{ type: "set-brands", ids: ["beymen"] }, { type: "set-tags", tags: ["x"], message: "" }, { type: "endpoint-input", text: "x" }] as DemoEvent[]) expect(reduceDemo(s, e)).toBe(s);
    expect(nextUpdateArguments(s)).toBeNull();
  });
});

describe("PHASE 03.1 payload demo page (ADR-024 construction)", () => {
  const html = buildPayloadDemoHtml();

  it("shows the required notice and controls, embeds no data, loads nothing external", () => {
    expect(html).toContain("DIAGNOSTIC ONLY — NO API REQUESTS OR SOURCE MODIFICATIONS.");
    for (const id of ["select-all", "brands", "tag-input", "tag-add", "tags", "counts", "json", "copy", "endpoint", "endpoint-reset", "endpoint-status", "submit"]) expect(html).toContain(`id="${id}"`);
    expect(html).toContain("Reset to Default Endpoint");
    expect(html).toMatch(/<button type="button" id="submit" disabled>/);
    expect(html).not.toContain("Keşfet");
    expect(html).not.toContain("beymen.com");
    expect(html).not.toMatch(/<script[^>]+src=|<link[^>]+href=|<iframe/i);
    expect(html.match(/<script/gi)).toHaveLength(1);
    // Our own page code (not the inlined official ext-apps bundle) uses no network API.
    const own = [PAYLOAD_DEMO_VIEW_SCRIPT, ...[...PAYLOAD_DEMO_HELPERS, ...PAYLOAD_DEMO_FUNCTIONS].map((f) => f.toString())].join("\n");
    expect(own).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|import\(/);
  });

  it("is a syntactically valid ES module (node --check)", () => {
    const dir = makeTempDir("lmcp-demo-html-");
    try {
      const file = join(dir, "demo.mjs");
      writeFileSync(file, /<script type="module">([\s\S]*)<\/script>/.exec(html)?.[1] ?? "");
      expect(() => execFileSync(process.execPath, ["--check", file], { stdio: "pipe" })).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the inlined functions are self-contained: they run in an isolated context exactly as in the page", () => {
    const code = [...PAYLOAD_DEMO_HELPERS, ...PAYLOAD_DEMO_FUNCTIONS].map((f) => f.toString()).join("\n");
    const out = runInNewContext(
      `${code}
      let s = reduceDemo(initialDemoState(), { type: "native-result", params: { structuredContent: input } });
      const added = addTagsFromInput(s.tags, "cop_locales");
      s = reduceDemo(s, { type: "set-tags", tags: added.tags, message: "" });
      s = reduceDemo(s, { type: "set-brands", ids: toggleAll(s.selectedBrands, s.session.brands.map((b) => b.id)) });
      ({ tags: s.tags, brands: s.selectedBrands.length, next: nextUpdateArguments(s), sas: selectAllState(s.selectedBrands.length, 5) });`,
      { input: session() },
    ) as { tags: string[]; brands: number; next: { revision: number; tags: string[] }; sas: string };
    expect(JSON.parse(JSON.stringify(out))).toEqual({ tags: ["atlas", "cop_locales"], brands: 5, next: expect.objectContaining({ revision: 1, tags: ["atlas", "cop_locales"], workflowMode: "MANUAL_EXPORT" }) as unknown, sas: "all" });
  });
});
