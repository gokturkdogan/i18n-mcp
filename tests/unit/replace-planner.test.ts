import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Candidate } from "../../src/extract/engine.js";
import { loadParser } from "../../src/intel/profile.js";
import { applyEdits, planFile, REPLACEMENT_KEY_PATTERN, unifiedDiff, verifyResult, type FilePlan, type PlannedEdit } from "../../src/replace/planner.js";
import { evaluateReplacementGate, type ReplacementGateInput } from "../../src/replace/prerequisites.js";
import type { ScopeFile } from "../../src/scope/scope-engine.js";

const sha = (b: Buffer | string): string => createHash("sha256").update(b).digest("hex");

/** Minimal hand-built candidate (only the fields the planner reads). */
function cand(text: string, needle: string, kind: Candidate["replacementContext"]["kind"], opts: { attr?: string; quote?: '"' | "'" | null; outerQuote?: '"' | "'" | null; nth?: number; raw?: string } = {}): Candidate {
  let at = -1;
  for (let i = 0; i <= (opts.nth ?? 0); i += 1) at = text.indexOf(needle, at + 1);
  if (at < 0) throw new Error(`needle ${needle} not found`);
  const start = at;
  const end = at + needle.length;
  let read = { start, end };
  if (kind === "vue-attribute-value" || kind === "html-attribute-value") {
    const q = opts.quote ?? '"';
    const attrStart = text.lastIndexOf(`${opts.attr}=`, at);
    read = { start: attrStart, end: end + (q ? 1 : 0) };
  }
  if (kind === "vue-bound-string-literal") {
    const directive = text.lastIndexOf(`:${opts.attr}=`, at);
    read = { start: directive, end: text.indexOf(opts.outerQuote ?? '"', end + 1) + 1 };
  }
  const line = text.slice(0, start).split("\n").length;
  const bytes = Buffer.from(text, "utf8");
  return {
    candidateId: `c-${start}`,
    sourceSha256: sha(bytes),
    range: { start, end, startLine: line, startColumn: start - text.lastIndexOf("\n", start - 1), endLine: line, endColumn: 1, byteStart: 0, byteEnd: 0 },
    readSpan: read,
    raw: opts.raw ?? text.slice(start, end),
    adapter: kind.startsWith("html") ? "html@1" : "vue-sfc@1",
    replacementContext: { kind, element: "x", attribute: opts.attr ?? null, quote: opts.quote === undefined ? (kind === "vue-text" || kind === "html-text" ? null : '"') : opts.quote, outerQuote: opts.outerQuote ?? null },
    localizationEvidence: { mechanisms: ["vue-i18n", "nuxt-i18n"], frameworks: ["vue"] },
  } as unknown as Candidate;
}
function scopeOf(text: string, ranges?: Array<[number, number]>): ScopeFile {
  return { path: "app/X.vue", current: { sha256: sha(Buffer.from(text, "utf8")) }, ranges: (ranges ?? [[0, text.length]]).map(([s, e]) => ({ kind: "added", startOffset: s, endOffset: e, startLine: 0, endLine: 0 })) } as unknown as ScopeFile;
}
async function plan(text: string, items: Array<{ candidate: Candidate; key: string }>, opts: { ranges?: Array<[number, number]>; nuxtAutoImport?: boolean; vueI18nEvidenced?: boolean } = {}) {
  return planFile({ path: "app/X.vue", bytes: Buffer.from(text, "utf8"), scopeFile: scopeOf(text, opts.ranges), items }, { ts: await loadParser(), nuxtAutoImport: opts.nuxtAutoImport ?? true, vueI18nEvidenced: opts.vueI18nEvidenced ?? true });
}
const SETUP = '\n<script setup lang="ts">\nconst { t } = useI18n()\n</script>\n';

describe("REQ-REP-004 exact edits (applyEdits, verifyResult, unifiedDiff)", () => {
  it("applies edits from original slices in ascending order; rejects overlaps, out-of-bounds edits and slice mismatches", () => {
    const e = (start: number, end: number, original: string, replacement: string) => ({ start, end, original, replacement });
    expect(applyEdits("abcdef", [e(4, 5, "e", "E"), e(0, 1, "a", "AA")])).toEqual({ ok: true, text: "AAbcdEf" });
    expect(applyEdits("abcdef", [e(0, 3, "abc", "x"), e(2, 4, "cd", "y")])).toEqual({ ok: false, reason: "OVERLAPPING_EDITS" });
    expect(applyEdits("abc", [e(1, 9, "bc", "x")])).toEqual({ ok: false, reason: "EDIT_OUT_OF_BOUNDS" });
    expect(applyEdits("abc", [e(0, 1, "z", "x")])).toEqual({ ok: false, reason: "SOURCE_SLICE_MISMATCH" });
  });

  it("verifyResult detects changed unrelated bytes and a wrong key or binding", async () => {
    const text = `<template>\n  <p>Merhaba</p>\n</template>${SETUP}`;
    const r = (await plan(text, [{ candidate: cand(text, "Merhaba", "vue-text"), key: "home.greeting.title" }])) as FilePlan;
    expect(verifyResult(r.beforeText, r.afterText, r.edits, "t")).toEqual([]);
    expect(verifyResult(r.beforeText, r.afterText.replace("<template>", "<template >"), r.edits, "t").join()).toMatch(/unrelated bytes changed/);
    expect(verifyResult(r.beforeText, r.afterText, r.edits.map((x) => ({ ...x, key: "other.key.value" })) as PlannedEdit[], "t").join()).toMatch(/no t\('other\.key\.value'\)/);
    expect(verifyResult(r.beforeText, r.afterText, r.edits, "translate").join()).toMatch(/no translate/);
  });

  it("unified diff: hunks with context, CRLF shown without terminators, missing final newline marked, no diff for identical text", () => {
    expect(unifiedDiff("a.vue", "x\n", "x\n")).toBe("");
    expect(unifiedDiff("a.vue", "a\r\nb\r\nc", "a\r\nB\r\nc")).toBe("--- a/a.vue\n+++ b/a.vue\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n\\ No newline at end of file\n");
  });

  it("REPLACEMENT_KEY_PATTERN never lets a key inject template or script syntax", () => {
    for (const ok of ["productDetail.actions.discover", "a-b_c:d.e", "x1.y2"]) expect(ok).toMatch(REPLACEMENT_KEY_PATTERN);
    for (const bad of ["a')+alert(1)+('", 'a"b', "a b", "{{x}}", "a\\b", "a`b", "<x>", "a&b", "$t", "a(b)", "", ".lead"]) expect(bad).not.toMatch(REPLACEMENT_KEY_PATTERN);
  });
});

describe("REQ-REP-002/005 planner contexts, bindings and fail-closed blocks", () => {
  it("reuses `$t` when the template already uses it; never adds a second binding", async () => {
    const text = `<template>\n  <h1>{{ $t('home.title.main') }}</h1>\n  <p>Yeni Metin</p>\n</template>\n`;
    const r = (await plan(text, [{ candidate: cand(text, "Yeni Metin", "vue-text"), key: "home.text.new" }])) as FilePlan;
    expect(r.binding).toMatchObject({ name: "$t", source: "EXISTING_GLOBAL_T" });
    expect(r.afterText).toBe(text.replace("<p>Yeni Metin</p>", "<p>{{ $t('home.text.new') }}</p>"));
  });

  it("compact interpolation style is preserved; single-quoted attributes keep their quote style", async () => {
    const text = `<template>\n  <h1>{{t('home.title.main')}}</h1>\n  <p>Yeni</p>\n  <b title='Bilgi'>i</b>\n</template>${SETUP}`;
    const r = (await plan(text, [
      { candidate: cand(text, "Yeni", "vue-text"), key: "home.text.new" },
      { candidate: cand(text, "Bilgi", "vue-attribute-value", { attr: "title", quote: "'" }), key: "home.text.info" },
    ])) as FilePlan;
    expect(r.afterText).toContain("<p>{{t('home.text.new')}}</p>");
    expect(r.afterText).toContain(`<b :title='t("home.text.info")'>i</b>`);
  });

  it("blocks: standard HTML, unsafe keys, slice mismatches, attribute spans outside the authorized range, duplicate bindings, unestablished mechanisms", async () => {
    const text = `<template>\n  <p>Metin</p>\n  <input placeholder="Ara" :placeholder="x">\n  <input\n    placeholder="Bul">\n</template>${SETUP}`;
    const html = (await plan(text, [{ candidate: cand(text, "Metin", "html-text"), key: "a.b.c" }])) as FilePlan;
    expect(html.blocked[0]?.reason).toBe("HTML_REPLACEMENT_MECHANISM_UNRESOLVED");
    const key = (await plan(text, [{ candidate: cand(text, "Metin", "vue-text"), key: "x')+alert(1)+('" }])) as FilePlan;
    expect(key.blocked[0]?.reason).toBe("KEY_NOT_SAFE_FOR_SOURCE");
    const slice = (await plan(text, [{ candidate: cand(text, "Metin", "vue-text", { raw: "Başka" }), key: "a.b.c" }])) as FilePlan;
    expect(slice.blocked[0]?.reason).toBe("SOURCE_SLICE_MISMATCH");
    const dup = (await plan(text, [{ candidate: cand(text, "Ara", "vue-attribute-value", { attr: "placeholder" }), key: "a.b.c" }])) as FilePlan;
    expect(dup.blocked[0]?.reason).toBe("DUPLICATE_ATTRIBUTE_BINDING");
    // Only the value line is authorized: converting `placeholder="Bul"` into a binding needs the whole attribute → blocked.
    const valueAt = text.indexOf('"Bul"');
    const narrow = (await plan(text, [{ candidate: cand(text, "Bul", "vue-attribute-value", { attr: "placeholder" }), key: "a.b.c" }], { ranges: [[valueAt + 1, valueAt + 4]] })) as FilePlan;
    expect(narrow.blocked[0]?.reason).toBe("ATTRIBUTE_SPAN_OUTSIDE_AUTHORIZED_RANGE");
    expect(narrow.blocked[0]?.requiredEdit).toBe(":placeholder=\"t('a.b.c')\"");
    expect(narrow.edits).toEqual([]);
    const mech = (await plan(text, [{ candidate: cand(text, "Metin", "vue-text"), key: "a.b.c" }], { vueI18nEvidenced: false })) as FilePlan;
    expect(mech.blocked[0]?.reason).toBe("BINDING_LOCALIZATION_MECHANISM_NOT_ESTABLISHED");
  });

  it("binding forms that are never guessed: composer object, composer without t, locally declared useI18n, `t` used elsewhere", async () => {
    const tpl = "<template>\n  <p>Metin</p>\n</template>\n";
    const cases: Array<[string, string]> = [
      ['\n<script setup lang="ts">\nconst i18n = useI18n()\n</script>\n', "BINDING_COMPOSER_WITHOUT_T"],
      ['\n<script setup lang="ts">\nconst { locale } = useI18n()\n</script>\n', "BINDING_COMPOSER_WITHOUT_T"],
      ['\n<script setup lang="ts">\nfunction useI18n() { return {} }\n</script>\n', "BINDING_IDENTIFIER_CONFLICT"],
      ['\n<script setup lang="ts">\nimport { t } from "./helpers"\n</script>\n', "BINDING_IDENTIFIER_CONFLICT"],
      ['\n<script setup lang="ts">\nconsole.info(t)\n</script>\n', "BINDING_IDENTIFIER_CONFLICT"],
      ['\n<script setup lang="ts">\nconst x = (\n</script>\n', "BINDING_SCRIPT_PARSE_ERRORS"],
    ];
    for (const [script, reason] of cases) {
      const text = tpl + script;
      const r = (await plan(text, [{ candidate: cand(text, "Metin", "vue-text"), key: "a.b.c" }])) as FilePlan;
      expect(r.blocked[0]?.reason, script).toBe(reason);
      expect(r.edits).toEqual([]);
    }
    // A template-level use of `t` (e.g. a prop) also forbids adding a `t` binding.
    const text = `<template>\n  <p>Metin</p>\n  <span>{{ t }}</span>\n</template>\n<script setup lang="ts">\nconst x = 1\n</script>\n`;
    expect(((await plan(text, [{ candidate: cand(text, "Metin", "vue-text"), key: "a.b.c" }])) as FilePlan).blocked[0]?.reason).toBe("BINDING_IDENTIFIER_CONFLICT");
  });

  it("an empty edit set leaves the file byte-identical (no diff, no hash change)", async () => {
    const text = `<template>\n  <p>Metin</p>\n</template>\n`;
    const r = (await plan(text, [{ candidate: cand(text, "Metin", "vue-text"), key: "a.b.c" }])) as FilePlan;
    expect(r.blocked[0]?.reason).toBe("BINDING_NO_SCRIPT_SETUP_BLOCK");
    expect(r.afterSha256).toBe(r.beforeSha256);
    expect(r.diff).toBe("");
  });

  it("two candidates claiming the same span are rejected as overlapping", async () => {
    const text = `<template>\n  <p>Metin</p>\n</template>${SETUP}`;
    const c = cand(text, "Metin", "vue-text");
    const r = await plan(text, [
      { candidate: c, key: "a.b.c" },
      { candidate: { ...c, candidateId: "c-other" }, key: "a.b.d" },
    ]);
    expect(r).toMatchObject({ error: "OVERLAPPING_EDITS" });
  });
});

describe("REQ-REP-001 / INV-008 replacement execution prerequisites (always BLOCKED in PHASE 08)", () => {
  const entries = [{ key: "a.b.c", tr: "Merhaba", en: "Hello" }];
  const targets = [
    { tenantId: 1, storeId: 1 },
    { tenantId: 2, storeId: 3 },
  ];
  const base: ReplacementGateInput = { replacementValid: true, eligibility: "ELIGIBLE", plan: { fingerprint: "R", payloadFingerprint: "P", payloadSha256: "S", candidateIds: ["c1"], entries, targets }, remote: null, authorization: null };
  const rows = (state: "CREATED_VERIFIED" | "PRE_EXISTING" | "UNKNOWN" = "CREATED_VERIFIED", n = 2) => targets.slice(0, n).map((t) => ({ key: "a.b.c", ...t, state, tr: "Merhaba", en: "Hello" }));
  const status = (i: Partial<ReplacementGateInput>, id: string) => evaluateReplacementGate({ ...base, ...i }).prerequisites.find((p) => p.id === id);

  it("remote evidence: absent, manual export, agent statement, bare 2xx and synthetic contracts never verify creation; every brand, create-only and exact values are required", () => {
    expect(status({}, "R3")?.detail).toMatch(/no remote creation evidence/);
    for (const provenance of ["MANUAL_EXPORT_UNVERIFIED", "AGENT_STATEMENT", "CALLER_BOOLEAN", "HTTP_2XX_ONLY", "SYNTHETIC_TEST"] as const) {
      expect(status({ remote: { provenance, payloadSha256: "S", createOnly: true, rows: rows() } }, "R3")).toMatchObject({ status: "NOT_SATISFIED" });
    }
    const est = { provenance: "ESTABLISHED_CONTRACT" as const, payloadSha256: "S", createOnly: true };
    expect(status({ remote: { ...est, rows: rows() } }, "R3")).toMatchObject({ status: "SATISFIED" });
    expect(status({ remote: { ...est, rows: rows("CREATED_VERIFIED", 1) } }, "R3")?.detail).toMatch(/every selected brand/);
    expect(status({ remote: { ...est, rows: rows("PRE_EXISTING") } }, "R3")?.detail).toMatch(/pre-existing remote record/);
    expect(status({ remote: { ...est, createOnly: false, rows: rows() } }, "R3")?.detail).toMatch(/create-only/);
    expect(status({ remote: { ...est, payloadSha256: "other", rows: rows() } }, "R3")?.detail).toMatch(/different request body/);
    expect(status({ remote: { ...est, rows: rows().map((r) => ({ ...r, en: "Hi" })) } }, "R3")?.detail).toMatch(/values different/);
  });

  it("authorization: review-only and API approvals are rejected; patch, payload and selection binding; replay rejected", () => {
    const a = { purpose: "SOURCE_REPLACEMENT" as const, replacementFingerprint: "R", payloadFingerprint: "P", candidateIds: ["c1"], consumed: false };
    expect(status({}, "R4")?.detail).toMatch(/review confirmation, tool argument or agent statement never authorizes/);
    expect(status({ authorization: { ...a, purpose: "REVIEW_ONLY" } }, "R4")?.detail).toMatch(/review-only confirmation is not an execution authorization/);
    expect(status({ authorization: { ...a, purpose: "API_SUBMISSION" } }, "R4")?.detail).toMatch(/API_SUBMISSION cannot authorize a source write/);
    expect(status({ authorization: a }, "R4")).toMatchObject({ status: "SATISFIED" });
    expect(status({ authorization: { ...a, consumed: true } }, "R4")?.detail).toMatch(/replay rejected/);
    expect(status({ authorization: { ...a, replacementFingerprint: "X" } }, "R4")?.detail).toMatch(/different source patch/);
    expect(status({ authorization: { ...a, candidateIds: ["c2"] } }, "R4")?.detail).toMatch(/different candidate selection/);
  });

  it("even with every evaluable prerequisite satisfied the decision stays BLOCKED (API blockers, host verification, production disabled)", () => {
    const d = evaluateReplacementGate({ ...base, remote: { provenance: "ESTABLISHED_CONTRACT", payloadSha256: "S", createOnly: true, rows: rows() }, authorization: { purpose: "SOURCE_REPLACEMENT", replacementFingerprint: "R", payloadFingerprint: "P", candidateIds: ["c1"], consumed: false } });
    expect(d).toMatchObject({ status: "BLOCKED", productionReplacementEnabled: false });
    expect(d.prerequisites.filter((p) => p.status === "NOT_SATISFIED").map((p) => p.id)).toEqual(["R5", "R6", "R7"]);
    expect(status({ eligibility: "PARTIALLY_ELIGIBLE" }, "R2")).toMatchObject({ status: "NOT_SATISFIED" });
    expect(status({ replacementValid: false }, "R1")).toMatchObject({ status: "NOT_SATISFIED" });
  });
});
