import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { addTagsFromInput, removeTag } from "../../src/payload/tags.js";
import { PAYLOAD_DEMO_HELPERS } from "../../src/ui/payload-demo-logic.js";
import { selectAllState, toggleAll, toggleBrand } from "../../src/ui/probe-logic.js";
import { buildReviewHtml } from "../../src/ui/review-html.js";
import { apiResultHeadline, displayedSelection, entryProblem, exportableJson, extractReviewSessionId, initialReviewState, nextReviewArguments, operationLines, reduceReview, REVIEW_FUNCTIONS, sendBlockedReason, visibleReplacement, type ReviewViewState } from "../../src/ui/review-logic.js";
import { REVIEW_VIEW_SCRIPT } from "../../src/ui/review-view.js";
import { makeTempDir } from "../helpers/temp-repo.js";

const SID = "11111111-2222-4333-8444-555555555555";
const BRANDS = [
  { id: "beymen", displayName: "Beymen", tenantId: 1, storeId: 1 },
  { id: "beymen-club", displayName: "Beymen Club", tenantId: 1, storeId: 2 },
  { id: "beymen-beauty", displayName: "Beymen Beauty", tenantId: 1, storeId: 6 },
  { id: "network", displayName: "Network", tenantId: 2, storeId: 3 },
  { id: "divarese", displayName: "Divarese", tenantId: 2, storeId: 1 },
];
function serverState(over: Record<string, unknown> = {}) {
  return {
    kind: "localization-mcp/review",
    reviewSessionId: SID,
    serverRevision: 1,
    appliedRequestRevision: 0,
    build: { version: "0.7.0", phase: "PHASE 07", buildId: "x" },
    repository: { name: "lumen-nuxt-shop", branch: "main" },
    scope: { eligibleFiles: 2 },
    extraction: { boundaryOccurrences: 3, selectedOccurrences: 3, coverage: "COMPLETE", partial: false },
    warnings: [],
    draft: { draftId: "d", revision: 2, status: "LOCALLY_VALIDATED", counts: {} },
    entries: ["a", "b", "c"].map((id) => ({ candidateId: `c-${id}`, path: "app/X.vue", line: 1, column: 1, component: "X", purpose: "text (p)", element: "p", attribute: null, tr: `<img src=x onerror=alert(1)> ${id}`, key: `x.y.${id}`, en: "E", status: "LOCALLY_VALIDATED", reasons: [], review: [], trReview: [] })),
    entriesTruncated: false,
    excluded: [],
    brands: BRANDS,
    selection: { brandIds: [], tags: ["atlas"], workflowMode: "MANUAL_EXPORT", endpoint: "http://default.example.invalid/bulkupsert" },
    defaults: { tags: ["atlas"], endpoint: "http://default.example.invalid/bulkupsert", method: "POST" },
    plan: null,
    planIssues: ["Select at least one brand."],
    confirmation: null,
    confirmationHistory: [],
    separation: { reviewConfirmation: "NOT_CONFIRMED" },
    directSubmission: { enabled: false, reasons: ["blocked"] },
    sourceReplacement: { enabled: false, reason: "PHASE 08" },
    ...over,
  };
}
const plan = (brandIds: string[]) => ({ planId: "p1", fingerprint: "f".repeat(64), sha256: "s", json: '[{"key":"x"}]', counts: { logicalKeys: 3, brands: brandIds.length, records: 3 * brandIds.length, languageValues: 6 * brandIds.length }, brandIds, tags: ["atlas"], workflowMode: "MANUAL_EXPORT", destination: null, gate: { blockers: [] }, exportWarnings: [], reviewRequirements: [], reviewCode: "ABCD-1234" });
const ready = (): ReviewViewState => reduceReview(initialReviewState(), { type: "native-result", params: { structuredContent: serverState() } });
function roundTrip(s: ReviewViewState, over: (args: Record<string, unknown>) => Record<string, unknown>): ReviewViewState {
  const args = nextReviewArguments(s) as Record<string, unknown>;
  const sent = reduceReview(s, { type: "request-sent", revision: args.requestRevision as number });
  return reduceReview(sent, { type: "server-result", revision: args.requestRevision as number, isError: false, structured: serverState({ appliedRequestRevision: args.requestRevision, serverRevision: (args.requestRevision as number) + 1, ...over(args) }) });
}

describe("REQ-UI-010 review view state (server-owned, stale-safe)", () => {
  it("adopts the native structured state; no brand selected; default tag and endpoint; nothing exportable yet", () => {
    const s = ready();
    expect(s).toMatchObject({ sessionId: SID, stateSource: "native", brands: [], tags: ["atlas"], mode: "MANUAL_EXPORT" });
    expect(exportableJson(s)).toBeNull();
  });

  it("text-only initial result: correlation marker → fallback fetch; foreign or missing markers fail closed", () => {
    const text = `Review opened\n[localization-mcp review-session ${SID}]`;
    let s = reduceReview(initialReviewState(), { type: "native-result", params: { content: [{ type: "text", text }] } });
    expect(s.checks.fallback).toBe("pending");
    s = reduceReview(s, { type: "fallback-result", requestedSessionId: SID, isError: false, structured: serverState() });
    expect(s.stateSource).toBe("fallback");
    expect(extractReviewSessionId("no marker")).toBeNull();
    expect(extractReviewSessionId(`[localization-mcp review-session ${SID}] [localization-mcp review-session 22222222-2222-4333-8444-555555555555]`)).toBeNull();
    const foreign = reduceReview(reduceReview(initialReviewState(), { type: "native-result", params: { content: [{ type: "text", text }] } }), { type: "fallback-result", requestedSessionId: SID, isError: false, structured: serverState({ reviewSessionId: "33333333-2222-4333-8444-555555555555" }) });
    expect(foreign.server).toBeNull();
  });

  it("five brands, Select All and partial selection; export only for the settled server payload", () => {
    let s = ready();
    s = reduceReview(s, { type: "set-brands", ids: toggleAll(s.brands, BRANDS.map((b) => b.id)) });
    expect(s.brands).toHaveLength(5);
    expect(selectAllState(s.brands.length, 5)).toBe("all");
    s = reduceReview(s, { type: "set-brands", ids: toggleBrand(s.brands, "beymen-club", BRANDS.map((b) => b.id)) });
    expect(selectAllState(s.brands.length, 5)).toBe("partial");
    s = reduceReview(s, { type: "set-brands", ids: ["network", "beymen"] });
    expect(s.brands).toEqual(["beymen", "network"]); // registry order
    expect(nextReviewArguments(s)).toMatchObject({ reviewSessionId: SID, requestRevision: 1, brandIds: ["beymen", "network"], tags: ["atlas"], workflowMode: "MANUAL_EXPORT" });
    expect(exportableJson(s)).toBeNull(); // pending
    s = roundTrip(s, () => ({ selection: { brandIds: ["beymen", "network"], tags: ["atlas"], workflowMode: "MANUAL_EXPORT", endpoint: "http://default.example.invalid/bulkupsert" }, plan: plan(["beymen", "network"]), planIssues: [] }));
    expect(exportableJson(s)).toBe('[{"key":"x"}]');
    // A new local change immediately withdraws the export until the server answers.
    const t = reduceReview(s, { type: "set-brands", ids: ["beymen"] });
    expect(exportableJson(t)).toBeNull();
  });

  it("tags: comma/space input, chips removal, validation feedback; endpoint edit and reset", () => {
    let s = ready();
    const added = addTagsFromInput(s.tags, "cop_locales, extra tag");
    s = reduceReview(s, { type: "set-tags", tags: added.tags, message: "" });
    expect(s.tags).toEqual(["atlas", "cop_locales", "extra", "tag"]);
    s = reduceReview(s, { type: "set-tags", tags: removeTag(removeTag(s.tags, "extra"), "tag"), message: "" });
    expect(s.tags).toEqual(["atlas", "cop_locales"]);
    expect(addTagsFromInput(s.tags, "bad\u200btag").rejected).toEqual([{ fragment: "bad\u200btag", reason: "CONTROL_OR_INVISIBLE_CHARACTER" }]);
    s = reduceReview(s, { type: "endpoint-input", text: "https://l10n.example.invalid/x" });
    expect(nextReviewArguments(s)).toMatchObject({ endpoint: "https://l10n.example.invalid/x" });
    s = reduceReview(s, { type: "endpoint-reset" });
    expect(s.endpoint).toBe("http://default.example.invalid/bulkupsert");
  });

  it("delayed, foreign and out-of-order results never overwrite newer state", () => {
    let s = reduceReview(ready(), { type: "set-brands", ids: ["beymen"] });
    s = reduceReview(s, { type: "request-sent", revision: 1 });
    const late = reduceReview(s, { type: "server-result", revision: 7, isError: false, structured: serverState({ appliedRequestRevision: 7 }) });
    expect(late.rejectedResults).toBe(1);
    const wrongApplied = reduceReview(s, { type: "server-result", revision: 1, isError: false, structured: serverState({ appliedRequestRevision: 2 }) });
    expect(wrongApplied.rejectedResults).toBe(1);
    const foreign = reduceReview(s, { type: "server-result", revision: 1, isError: false, structured: serverState({ appliedRequestRevision: 1, reviewSessionId: "33333333-2222-4333-8444-555555555555" }) });
    expect(foreign.rejectedResults).toBe(1);
    const older = reduceReview(reduceReview(s, { type: "server-result", revision: 1, isError: false, structured: serverState({ appliedRequestRevision: 1, serverRevision: 5 }) }), { type: "set-brands", ids: ["beymen", "network"] });
    const sent2 = reduceReview(older, { type: "request-sent", revision: 2 });
    expect(reduceReview(sent2, { type: "server-result", revision: 2, isError: false, structured: serverState({ appliedRequestRevision: 2, serverRevision: 3 }) }).rejectedResults).toBe(1);
    // While a request is in flight no second one is sent.
    expect(nextReviewArguments(sent2)).toBeNull();
  });

  it("edits stay local until Apply; Apply sends only key/en with the expected draft revision; Turkish is never sent", () => {
    let s = ready();
    s = reduceReview(s, { type: "edit", candidateId: "c-a", field: "key", value: "x.y.new" });
    s = reduceReview(s, { type: "edit", candidateId: "c-a", field: "en", value: "New" });
    expect(nextReviewArguments(s)).toBeNull();
    s = reduceReview(s, { type: "apply-edits" });
    const args = nextReviewArguments(s) as Record<string, unknown>;
    expect(args).toMatchObject({ expectedDraftRevision: 2, edits: [{ candidateId: "c-a", key: "x.y.new", en: "New" }] });
    expect(JSON.stringify(args)).not.toMatch(/"tr"|onerror/);
    expect(reduceReview(s, { type: "edit", candidateId: "c-unknown", field: "key", value: "z" }).edits).toEqual(s.edits);
  });

  it("narrowing stays inside the boundary, never empties the selection, and restores only excluded boundary occurrences", () => {
    let s = reduceReview(ready(), { type: "toggle-candidate", candidateId: "c-b" });
    expect(displayedSelection(s)).toEqual(["c-a", "c-c"]);
    expect(nextReviewArguments(s)).toMatchObject({ keepCandidateIds: ["c-a", "c-c"] });
    expect(reduceReview(s, { type: "toggle-candidate", candidateId: "c-invented" })).toBe(s);
    s = roundTrip(s, () => ({ entries: serverState().entries.filter((e) => e.candidateId !== "c-b"), excluded: [{ candidateId: "c-b", path: "app/X.vue", line: 1, tr: "b" }] }));
    s = reduceReview(s, { type: "toggle-candidate", candidateId: "c-b" });
    expect(displayedSelection(s)).toEqual(["c-a", "c-c", "c-b"]);
    let one = ready();
    one = reduceReview(reduceReview(one, { type: "toggle-candidate", candidateId: "c-a" }), { type: "toggle-candidate", candidateId: "c-b" });
    expect(reduceReview(one, { type: "toggle-candidate", candidateId: "c-c" }).message).toMatch(/At least one/);
  });

  it("honest clipboard status; a server rejection keeps the previous state and refreshes; confirmation results refresh", () => {
    const s = ready();
    expect(reduceReview(s, { type: "copy-result", method: null }).copy).toMatch(/not copied/);
    expect(reduceReview(s, { type: "copy-result", method: "clipboard API" }).copy).toBe("copied (clipboard API)");
    const sent = reduceReview(reduceReview(s, { type: "set-brands", ids: ["beymen"] }), { type: "request-sent", revision: 1 });
    const rejected = reduceReview(sent, { type: "server-result", revision: 1, isError: true, structured: { message: "stale" } });
    expect(rejected).toMatchObject({ refresh: true, server: s.server });
    const confirmed = reduceReview(s, { type: "confirm-result", isError: false, structured: { outcome: "declined", detail: "The developer declined." }, error: null });
    expect(confirmed).toMatchObject({ confirm: { status: "declined" }, refresh: true });
  });
});

describe("REQ-UI-015 compact review layout (AC-140)", () => {
  const html = buildReviewHtml();
  const scrollBoxes = (): string[] => [...html.matchAll(/<(\w+)[^>]*class="[^"]*scroll-box[^"]*"[^>]*id="([^"]+)"/g)].map((m) => m[2] as string);

  it("AC-140 bounded areas scroll internally with max-height (never a fixed height): entries 220px, JSON output 160px, API response 160px (hidden until a real request); text wraps instead of overflowing horizontally", () => {
    expect(html).toMatch(/\.scroll-box \{ overflow-y: auto; overflow-x: hidden;/);
    expect(html).toContain("#entries-scroll { max-height: 220px; margin-top: 6px; }");
    expect(html).toMatch(/textarea\.json-out \{ min-height: 0; max-height: 160px; resize: none; overflow-y: auto; overflow-x: hidden; white-space: pre-wrap; overflow-wrap: anywhere;/);
    expect(html).toMatch(/#api-response, #api-check \{ max-height: 160px; white-space: pre-wrap; overflow-wrap: anywhere;/);
    expect(html).toContain("body { padding: 8px; overflow-wrap: anywhere; }");
    expect(html).toMatch(/<section id="api-response-section" hidden/);
    expect(html).toMatch(/<textarea id="json" class="json-out"/);
    expect(html).toMatch(/<textarea id="endpoint" class="wrap-field mono" rows="1"/);
    expect(html).not.toMatch(/#(entries-scroll|json|api-response) \{[^}]*[^-]height: \d+px/);
  });

  it("AC-140 headings, counts, Copy and the store/tag/URL/Send controls stay outside the scroll containers; scroll containers are never nested; the view keeps scroll position and focus and never cuts the payload or response", () => {
    expect(scrollBoxes().sort()).toEqual(["api-check", "api-response", "entries-scroll", "op-detail", "replacement-files"]);
    // The entries box contains only the list; the heading with the key count precedes it.
    expect(html.indexOf('id="entries-count"')).toBeLessThan(html.indexOf('id="entries-scroll"'));
    expect(html).toContain('<div class="scroll-box" id="entries-scroll"><ul class="entries" id="entries" aria-label="Localization entries"></ul></div>');
    // Every other scroll container is empty in the page: only rendered data goes inside, never a control or heading.
    expect(html).toMatch(/<div class="scroll-box" id="replacement-files"><\/div>/);
    expect(html).toMatch(/<ul class="plain small mono scroll-box" id="op-detail"><\/ul>/);
    expect(html).toMatch(/<pre class="mono small scroll-box" id="api-response"[^>]*><\/pre>/);
    expect(html).toMatch(/<pre class="mono small scroll-box" id="api-check"[^>]*><\/pre>/);
    expect(html.indexOf('id="api-response-summary"')).toBeLessThan(html.indexOf('id="api-response"'));
    expect(html.indexOf('id="copy-response"')).toBeLessThan(html.indexOf('id="api-response"'));
    // View behaviour (browser-only code, asserted on the script text).
    expect(REVIEW_VIEW_SCRIPT).toContain("const top = scroller.scrollTop;");
    expect(REVIEW_VIEW_SCRIPT).toContain("input.focus({ preventScroll: true });");
    expect(REVIEW_VIEW_SCRIPT).toMatch(/function setAreaText\(area, text\) \{[\s\S]*?const top = area\.scrollTop;[\s\S]*?area\.scrollTop = top;/);
    expect(REVIEW_VIEW_SCRIPT).toContain("check: JSON.stringify(check, null, 2)");
    expect(REVIEW_VIEW_SCRIPT).not.toMatch(/\.slice\(0, (JSON_MAX|160|220)/);
  });
});

describe("REQ-UI-016 compact everyday review (AC-141)", () => {
  const html = buildReviewHtml();
  const body = html.slice(html.indexOf("<body>"), html.indexOf('<script type="module">'));
  const diagnostics = body.slice(body.indexOf('<div hidden id="diagnostics">'));

  it("AC-141 before a request only the whitelist is visible: heading + key count, entries, stores with Select all/Clear all, tags, JSON with record count and Copy, collapsed API settings, Send Request; secondary sections start hidden; technical detail is gone or hidden", () => {
    // Visible by default (no hidden attribute): exactly these blocks.
    expect(body).toMatch(/<h1>Localization <span class="count" id="entries-count">/);
    expect(body).toMatch(/<section aria-labelledby="h-stores">[\s\S]*id="select-all"[\s\S]*id="brands"/);
    expect(body).toMatch(/<section aria-labelledby="h-tags">[\s\S]*id="tags"[\s\S]*id="tag-input"/);
    expect(body).toMatch(/<section aria-labelledby="h-json">[\s\S]*id="counts"[\s\S]*id="copy"[\s\S]*id="json"/);
    expect(body).toMatch(/<details id="api-settings">\s*<summary>API settings<\/summary>/);
    expect(body).not.toMatch(/<details id="api-settings" open/);
    // Hidden until relevant.
    for (const id of ["stale", "left-out", "api-response-section", "replace-section", "manual-section", "recovery-section", "replace-review"]) expect(body, id).toMatch(new RegExp(`id="${id}"[^>]*hidden|hidden[^>]*id="${id}"`));
    // Removed from the default interface.
    for (const gone of ["A. Repository", "B. Localization", "Target brands", "Workflow", "Manual Export", "Direct API Submission", "Apply edits", "Discard edits", "Confirm review", "Status dimensions", "Source replacement preview", "Candidate", "tenantId", "storeId", "Validation"]) expect(body.slice(0, body.indexOf('<div hidden id="diagnostics">')), gone).not.toContain(gone);
    expect(body).not.toMatch(/name="mode"|id="apply"|id="discard"|id="confirm"/);
    // Build and version information only in the hidden diagnostics block.
    expect(diagnostics).toContain('id="page-build"');
    expect(body.indexOf('id="page-build"')).toBeGreaterThan(body.indexOf('<div hidden id="diagnostics">'));
  });

  it("AC-141 short, actionable messages: inline entry errors, Send availability and API outcomes (success only when complete; partial, unknown and not-sent never look like success)", () => {
    expect(entryProblem({ status: "LOCALLY_VALIDATED", reasons: [] })).toBeNull();
    expect(entryProblem({ status: "REJECTED", reasons: [{ code: "EXISTING_KEY_CONFLICT", detail: "x" }] })).toBe("This key already exists in the repository. Choose a different key.");
    expect(entryProblem({ status: "REJECTED", reasons: [{ code: "DUPLICATE_NEW_KEY", detail: "x" }] })).toBe("This key is already used by another entry.");
    expect(entryProblem({ status: "REJECTED", reasons: [{ code: "NAMING_RULE_VIOLATION", detail: "x" }] })).toMatch(/naming rules/);
    expect(entryProblem({ status: "REJECTED", reasons: [{ code: "EN_EMPTY", detail: "x" }] })).toMatch(/English text/);
    expect(entryProblem({ status: "UNRESOLVED", reasons: [{ code: "DYNAMIC_KEY_OVERLAP", detail: "x" }] })).toMatch(/may collide/);
    const st = (over: Record<string, unknown>) => ({ stale: null, plan: plan(["beymen"]), directSubmissionEnabled: false, directSubmissionReasons: [], selection: { brandIds: ["beymen"], tags: ["atlas"], workflowMode: "DIRECT_API_SUBMISSION", endpoint: "" }, ...over }) as Parameters<typeof sendBlockedReason>[0];
    expect(sendBlockedReason(st({ directSubmissionEnabled: true }))).toBeNull();
    expect(sendBlockedReason(st({ directSubmissionReasons: ["P7 Durable operation records and cross-process lock (owner storage policy, OD-016 / BLK-009): activation.stateDirectory is not ENABLED"] }))).toBe("Sending is turned off in this computer's Localization MCP settings. Copy the JSON instead.");
    expect(sendBlockedReason(st({ directSubmissionReasons: ["P6 Direct mode with an allowlisted destination and authorized transport: not allowlisted"] }))).toMatch(/not authorized/);
    expect(sendBlockedReason(st({ plan: null, selection: { brandIds: [], tags: ["atlas"], workflowMode: "DIRECT_API_SUBMISSION", endpoint: "" } }))).toBe("Select at least one store.");
    expect(sendBlockedReason(st({ stale: ["x"] }))).toMatch(/out of date/);
    expect(sendBlockedReason(st({ directSubmissionReasons: ["the operation for this payload is EXPORTED: a payload is sent at most once"] }))).toMatch(/never sent twice/);
    const head = (mutationOutcome: string, confirmed: number | null = 3, expected: number | null = 3) => apiResultHeadline({ origin: "DIRECT", mutationOutcome, httpStatus: 200, confirmed, expected, notes: ["nothing was sent (ENOTFOUND) — check the VPN connection"] });
    expect(head("CONFIRMED")).toEqual({ tone: "ok", text: "HTTP 200 · Success: all records confirmed (3 of 3 record(s) confirmed)." });
    expect(head("PARTIAL", 2)).toMatchObject({ tone: "warn", text: expect.stringMatching(/Partial — NOT complete: 2 of 3/) as unknown });
    expect(head("UNKNOWN")).toMatchObject({ tone: "bad", text: expect.stringMatching(/Outcome unknown — NOT a success/) as unknown });
    expect(head("NOT_SENT")).toMatchObject({ tone: "bad", text: expect.stringMatching(/^Nothing was sent\. .*VPN/) as unknown });
  });

  it("AC-141 edits validate automatically without Apply; a value typed while the previous one is being validated stays pending (never dropped), and no JSON is exportable while any edit is unvalidated", () => {
    let s = reduceReview(ready(), { type: "edit", candidateId: "c-a", field: "key", value: "x.y.first" });
    expect(exportableJson(s)).toBeNull();
    s = reduceReview(s, { type: "apply-edits" });
    const args = nextReviewArguments(s) as Record<string, unknown>;
    expect(args.edits).toEqual([{ candidateId: "c-a", key: "x.y.first", en: "E" }]);
    s = reduceReview(s, { type: "request-sent", revision: args.requestRevision as number });
    s = reduceReview(s, { type: "edit", candidateId: "c-a", field: "key", value: "x.y.second" });
    s = reduceReview(s, { type: "server-result", revision: args.requestRevision as number, isError: false, structured: serverState({ appliedRequestRevision: args.requestRevision, serverRevision: 2 }) });
    expect(s.edits["c-a"]).toEqual({ key: "x.y.second", en: "E" });
    expect(exportableJson(s)).toBeNull();
    // The settled edit is cleared when the validated value is still the current one.
    let t = reduceReview(ready(), { type: "edit", candidateId: "c-b", field: "en", value: "B" });
    t = reduceReview(t, { type: "apply-edits" });
    const a2 = nextReviewArguments(t) as Record<string, unknown>;
    t = reduceReview(t, { type: "request-sent", revision: a2.requestRevision as number });
    t = reduceReview(t, { type: "server-result", revision: a2.requestRevision as number, isError: false, structured: serverState({ appliedRequestRevision: a2.requestRevision, serverRevision: 2 }) });
    expect(t.edits).toEqual({});
    expect(REVIEW_VIEW_SCRIPT).toContain("EDIT_VALIDATE_DELAY_MS = 800");
    expect(REVIEW_VIEW_SCRIPT).toMatch(/addEventListener\("focusout", \(ev\) => \{ if \(ev\.target && ev\.target\.dataset && ev\.target\.dataset\.field\) validateEdits\(\); \}\)/);
  });

  it("AC-141 left-out texts are reported, Send Request runs the separate host-confirmed steps in order, replacement and the API response appear only when relevant, and the raw response is kept apart from the server's check", () => {
    const s = reduceReview(initialReviewState(), { type: "native-result", params: { structuredContent: serverState({ extraction: { boundaryOccurrences: 3, selectedOccurrences: 3, coverage: "COMPLETE", partial: false, notInReview: 2 } }) } });
    expect(s.server?.extraction.notInReview).toBe(2);
    expect(ready().server?.extraction.notInReview).toBeNull();
    expect(REVIEW_VIEW_SCRIPT).toMatch(/detected texts could not be localized and are not included/);
    expect(REVIEW_VIEW_SCRIPT).toMatch(/async function sendRequest\(\) \{[\s\S]*?await confirmReview\(\);[\s\S]*?conf\.outcome !== "accepted" && conf\.outcome !== "already_confirmed"[\s\S]*?await prepareOperation\(\);[\s\S]*?localization_execute_api_submission/);
    expect(REVIEW_VIEW_SCRIPT).toMatch(/const confirmed = !!currentOp && \(currentOp\.state === "DIRECT_RESPONSE_CONFIRMED" \|\| currentOp\.state === "MANUAL_RESPONSE_CONFIRMED"\);/);
    expect(REVIEW_VIEW_SCRIPT).toMatch(/byId\("replace"\)\.disabled = !confirmed \|\| !rep \|\| !st\.sourceReplacementEnabled/);
    expect(REVIEW_VIEW_SCRIPT).toMatch(/const showApi = !!apiResponse && !!op && op\.operationId === apiResponse\.operationId;/);
    expect(REVIEW_VIEW_SCRIPT).toMatch(/raw\.status === "AVAILABLE" \? raw\.text : null/);
  });
});

describe("REQ-UI-011 review page (ADR-024 construction; inert untrusted data)", () => {
  const html = buildReviewHtml();

  it("contains every section and control, embeds no repository data, loads nothing external, renders data as text only", () => {
    expect(html).toContain("Send opens confirmation dialogs in Cursor. Existing remote keys are updated (upsert).");
    for (const id of ["entries-count", "entries", "select-all", "brands", "tag-input", "tag-add", "tags", "counts", "json", "copy", "endpoint", "endpoint-reset", "endpoint-status", "direct", "review-code", "replace", "separation"]) expect(html).toContain(`id="${id}"`);
    expect(html).toMatch(/<button type="button" class="primary" id="direct" disabled>Send Request<\/button>/);
    expect(html).toMatch(/<button type="button" id="replace" disabled>/);
    for (const id of ["op-prepare", "manual-response", "manual-validate"]) expect(html).toContain(`id="${id}"`);
    expect(html).toMatch(/<textarea id="manual-response" maxlength="1000000"/);
    const flags = reduceReview(initialReviewState(), { type: "native-result", params: { structuredContent: serverState({ directSubmission: { enabled: true, reasons: [] }, sourceReplacement: { enabled: false, reason: "R3" }, manualResponse: { enabled: true, reason: "paste" } }) } });
    expect(flags.server).toMatchObject({ directSubmissionEnabled: true, sourceReplacementEnabled: false, manualResponseEnabled: true });
    expect(reduceReview(initialReviewState(), { type: "native-result", params: { structuredContent: serverState({ directSubmission: { enabled: "yes" } }) } }).server?.directSubmissionEnabled).toBe(false);
    // The view sends identifiers and expected hashes only — never a URL, body, state or approval field.
    expect(REVIEW_VIEW_SCRIPT).toMatch(/localization_execute_api_submission", \{ operationId: opId, expectedPayloadSha256: prep\.operation\.payloadPlan\.sha256 \}/);
    expect(REVIEW_VIEW_SCRIPT).not.toMatch(/approved|confirmed: true|endpoint:.*execute/);
    expect(html).not.toMatch(/beymen\.com|Keşfet/);
    expect(html).not.toMatch(/<script[^>]+src=|<link[^>]+href=|<iframe/i);
    expect(html.match(/<script/gi)).toHaveLength(1);
    const own = [REVIEW_VIEW_SCRIPT, ...[...PAYLOAD_DEMO_HELPERS, ...REVIEW_FUNCTIONS].map((f) => f.toString())].join("\n");
    expect(own).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|import\(|window\.open|location\.(href|assign)/);
    // Repository-derived values are only ever assigned as text, never as markup.
    expect(own).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  });

  it("is a syntactically valid ES module (node --check)", () => {
    const dir = makeTempDir("lmcp-review-html-");
    try {
      const file = join(dir, "review.mjs");
      writeFileSync(file, /<script type="module">([\s\S]*)<\/script>/.exec(html)?.[1] ?? "");
      expect(() => execFileSync(process.execPath, ["--check", file], { stdio: "pipe" })).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the inlined functions are self-contained and run in an isolated context exactly as in the page", () => {
    const code = [...PAYLOAD_DEMO_HELPERS, ...REVIEW_FUNCTIONS].map((f) => f.toString()).join("\n");
    const out = runInNewContext(
      `${code}
      let s = reduceReview(initialReviewState(), { type: "native-result", params: { structuredContent: input } });
      s = reduceReview(s, { type: "set-tags", tags: addTagsFromInput(s.tags, "cop_locales").tags, message: "" });
      s = reduceReview(s, { type: "set-brands", ids: toggleAll(s.brands, s.server.brands.map((b) => b.id)) });
      ({ next: nextReviewArguments(s), sas: selectAllState(s.brands.length, 5), tr: s.server.entries[0].tr });`,
      { input: serverState() },
    ) as { next: Record<string, unknown>; sas: string; tr: string };
    expect(JSON.parse(JSON.stringify(out))).toEqual({ next: expect.objectContaining({ requestRevision: 1, tags: ["atlas", "cop_locales"], brandIds: BRANDS.map((b) => b.id) }) as unknown, sas: "all", tr: "<img src=x onerror=alert(1)> a" });
  });
});

describe("REQ-UI-013 source diff preview and stale handling in the view (PHASE 08)", () => {
  const replacement = { replacementPlanId: "r1", fingerprint: "a".repeat(64), eligibility: "ELIGIBLE", counts: { selected: 3, files: 1, replacements: 3, bindingAdditions: 0, blocked: 0 }, files: [{ path: "app/X.vue", replacements: 3, additions: 0, binding: "t (EXISTING_COMPOSER)", diff: "--- a/app/X.vue\n+++ b/app/X.vue\n-<p>x</p>\n+<p>{{ t('a.b.c') }}</p>\n<img src=x onerror=alert(1)>\n", diffTruncated: false }], blocked: [], coverageRestrictions: [], execution: { status: "DISABLED", blockers: ["R7 Production source replacement enabled: DISABLED"] } };

  it("shows the server's source diff only for the settled state and withdraws it while any change is pending", () => {
    const s = reduceReview(initialReviewState(), { type: "native-result", params: { structuredContent: serverState({ plan: plan(["beymen"]), replacement, selection: { brandIds: ["beymen"], tags: ["atlas"], workflowMode: "MANUAL_EXPORT", endpoint: "http://default.example.invalid/bulkupsert" } }) } });
    expect(visibleReplacement(s)?.fingerprint).toBe("a".repeat(64));
    expect(visibleReplacement(reduceReview(s, { type: "set-tags", tags: ["atlas", "x"], message: "" }))).toBeNull();
    expect(visibleReplacement(reduceReview(s, { type: "edit", candidateId: "c-a", field: "key", value: "z.y.x" }))).toBeNull();
    // A malformed replacement section from the server is ignored (never rendered partially).
    const bad = reduceReview(initialReviewState(), { type: "native-result", params: { structuredContent: serverState({ replacement: { fingerprint: 1 } }) } });
    expect(bad.server?.replacement).toBeNull();
  });

  it("a stale review sends nothing more and shows the stale reasons; repeated server errors stop automatic refreshes (no request loop)", () => {
    const stale = reduceReview(initialReviewState(), { type: "native-result", params: { structuredContent: serverState({ stale: { reasons: ["EXTRACTION_STALE: source changed"] } }) } });
    expect(stale.server?.stale).toEqual(["EXTRACTION_STALE: source changed"]);
    expect(stale.message).toMatch(/STALE/);
    expect(nextReviewArguments(reduceReview(stale, { type: "set-brands", ids: ["beymen"] }))).toBeNull();
    let s = reduceReview(ready(), { type: "set-brands", ids: ["beymen"] });
    s = reduceReview(s, { type: "request-sent", revision: 1 });
    s = reduceReview(s, { type: "server-result", revision: 1, isError: true, structured: { message: "unknown session" } });
    expect(s).toMatchObject({ refresh: true, errorStreak: 1 });
    const args = nextReviewArguments(s) as Record<string, unknown>;
    s = reduceReview(s, { type: "request-sent", revision: args.requestRevision as number });
    s = reduceReview(s, { type: "server-result", revision: args.requestRevision as number, isError: true, structured: { message: "unknown session" } });
    expect(s).toMatchObject({ refresh: false, errorStreak: 2 });
    expect(s.message).toMatch(/Automatic refresh stopped/);
    expect(nextReviewArguments(s)).toBeNull();
  });

  it("the page has the source replacement preview section with a replacement button that starts disabled (enabled only by the server state) and a stale banner", () => {
    const html = buildReviewHtml();
    for (const id of ["replace-section", "replace-open", "replace-review", "replacement-summary", "replacement-files", "replacement-blocked", "stale"]) expect(html).toContain(`id="${id}"`);
    expect(html).toMatch(/<section id="replace-section" hidden>/);
    expect(html).toMatch(/<div id="replace-review" hidden>/);
    expect(html).toMatch(/<button type="button" id="replace" disabled>Confirm replacement \(host dialog\)<\/button>/);
    expect(REVIEW_VIEW_SCRIPT).toMatch(/el\("pre", f\.diff/);
  });
});

describe("REQ-UI-014 operation status and recovery section (PHASE 09)", () => {
  const op = (state: string, over: Record<string, unknown> = {}) => ({ operationId: "op-1", state, terminal: ["COMPLETED", "RECOVERY_REQUIRED", "BLOCKED", "STALE", "CANCELLED"].includes(state), workflowMode: "MANUAL_EXPORT", currentPlan: true, payloadSha256: "a".repeat(64), replacementPlanId: "rp-1", replacementFingerprint: "f".repeat(64), remote: { outcome: "INCOMPLETE", origin: "DIRECT_RESPONSE", expected: 6, confirmed: 4, missingOrMismatched: 2, unresolved: 0 }, replacement: { status: "PARTIAL", affectedFiles: 2, written: 1, failed: 1, notAttempted: 0 }, recoveryRequired: state === "RECOVERY_REQUIRED", blockers: [], ...over });

  it("never presents unknown, partial, in-progress or recovery states as a success; confirmed responses never claim creation; pasted evidence and historical payloads are labelled", () => {
    expect(operationLines(null)[0]).toMatch(/No localization operation/);
    expect(operationLines(op("REMOTE_OUTCOME_UNKNOWN"))[0]).toMatch(/UNKNOWN remote outcome — NOT a success/);
    expect(operationLines(op("REMOTE_PARTIAL"))[0]).toMatch(/PARTIAL — NOT a success/);
    expect(operationLines(op("SUBMISSION_IN_PROGRESS"))[0]).toMatch(/in progress — NOT a success/);
    expect(operationLines(op("RECOVERY_REQUIRED")).join(" ")).toMatch(/RECOVERY REQUIRED — NOT a success.*RECOVERY REQUIRED/);
    expect(operationLines(op("COMPLETED", { currentPlan: false }))[0]).toMatch(/completed\) · for an earlier payload \(historical\)/);
    expect(operationLines(op("DIRECT_RESPONSE_CONFIRMED"))[0]).toMatch(/API response confirmed every record \(created or updated\)/);
    expect(operationLines(op("MANUAL_RESPONSE_CONFIRMED", { remote: { outcome: "CONFIRMED", origin: "MANUAL_RESPONSE", expected: 6, confirmed: 6, missingOrMismatched: 0, unresolved: 0 } })).join(" ")).toMatch(/owner-provided evidence.*\(pasted, host-confirmed\)/);
    expect(operationLines(op("REMOTE_PARTIAL"))[1]).toBe("Response status: INCOMPLETE (direct) · expected 6 · confirmed 4 · missing/mismatched 2 · unresolved 0");
  });

  it("adopts a well-formed operation section, ignores a malformed one; the execution controls start disabled and follow only the server's availability flags", () => {
    const good = reduceReview(initialReviewState(), { type: "native-result", params: { structuredContent: serverState({ operation: op("EXPORTED"), operationCount: 1 }) } });
    expect(good.server?.operation?.operationId).toBe("op-1");
    const bad = reduceReview(initialReviewState(), { type: "native-result", params: { structuredContent: serverState({ operation: { operationId: 5 } }) } });
    expect(bad.server?.operation).toBeNull();
    const html = buildReviewHtml();
    for (const id of ["operation-summary", "op-copy-historical", "op-status", "op-recovery", "op-json", "op-detail", "op-message"]) expect(html).toContain(`id="${id}"`);
    expect(html).toMatch(/<button type="button" class="primary" id="direct" disabled>/);
    expect(html).toMatch(/<button type="button" id="replace" disabled>/);
    expect(html).toMatch(/<details id="manual-section" hidden>/);
    expect(html).toMatch(/<details id="recovery-section" hidden>/);
    for (const id of ["op-prepare", "manual-response", "manual-validate"]) expect(html).toContain(`id="${id}"`);
    expect(html).toMatch(/<textarea id="manual-response" maxlength="1000000"/);
    const flags = reduceReview(initialReviewState(), { type: "native-result", params: { structuredContent: serverState({ directSubmission: { enabled: true, reasons: [] }, sourceReplacement: { enabled: false, reason: "R3" }, manualResponse: { enabled: true, reason: "paste" } }) } });
    expect(flags.server).toMatchObject({ directSubmissionEnabled: true, sourceReplacementEnabled: false, manualResponseEnabled: true });
    expect(reduceReview(initialReviewState(), { type: "native-result", params: { structuredContent: serverState({ directSubmission: { enabled: "yes" } }) } }).server?.directSubmissionEnabled).toBe(false);
    // The view sends identifiers and expected hashes only — never a URL, body, state or approval field.
    expect(REVIEW_VIEW_SCRIPT).toMatch(/localization_execute_api_submission", \{ operationId: opId, expectedPayloadSha256: prep\.operation\.payloadPlan\.sha256 \}/);
    expect(REVIEW_VIEW_SCRIPT).not.toMatch(/approved|confirmed: true|endpoint:.*execute/);
    // Late operation responses are dropped (sequence check) and copying reports honestly.
    expect(REVIEW_VIEW_SCRIPT).toMatch(/if \(seq !== opSeq/);
    expect(REVIEW_VIEW_SCRIPT).toMatch(/records nothing, authorizes nothing and never sends/);
  });
});
