import type * as TS from "typescript";
import type { TemplateChildNode } from "@vue/compiler-dom";
import type { Candidate } from "../extract/engine.js";
import { diffLines, splitLines } from "../scope/line-diff.js";
import type { ScopeFile } from "../scope/scope-engine.js";
import { decodeSource, sha256 } from "../scope/source-text.js";
import { declaredTemplateNames, directives, expressionAst, NODE, parseSfc, type BabelNode, type ElementNode } from "../vue/sfc.js";
import type { BindingRulePolicy } from "./binding-rules.js";
import { resolveVueBinding, type BindingResolution, type BindingSource } from "./vue-binding.js";

/**
 * Exact replacement planning (PHASE 08, REPLACEMENT_POLICY §3–§8).
 *
 * Input is server-owned evidence only: the decoded current bytes of an eligible file, its Git scope ranges and the
 * extraction candidates selected by the payload plan with their validated keys. Every edit is an exact span of the
 * ORIGINAL text with the expected original slice; the resulting text is assembled from original slices (never AST
 * re-serialization, never formatting). Unsupported or unauthorized contexts are blocked, never widened.
 */

export const REPLACEMENT_KEY_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,254}$/;

export interface PlannedEdit {
  kind: "OCCURRENCE" | "IMPORT_ADDITION" | "BINDING_ADDITION";
  candidateId: string | null;
  key: string | null;
  context: Candidate["replacementContext"]["kind"] | null;
  /** UTF-16 offsets into the decoded ORIGINAL text (BOM excluded), half-open. Insertions have start === end. */
  start: number;
  end: number;
  line: number;
  column: number;
  original: string;
  replacement: string;
  /** Inside one authorized changed range of the Git scope; false only for §8.4 binding/import additions. */
  insideChangedRange: boolean;
}

export interface BlockedCandidate {
  candidateId: string;
  path: string;
  line: number;
  column: number;
  reason: string;
  detail: string;
  requiredEdit: string | null;
}

export interface FilePlan {
  path: string;
  bom: boolean;
  eol: "lf" | "crlf" | "mixed" | "none";
  finalNewline: boolean;
  beforeSha256: string;
  afterSha256: string;
  beforeText: string;
  afterText: string;
  afterBytes: Buffer;
  binding: { name: string; source: BindingSource; detail: string } | null;
  edits: PlannedEdit[];
  blocked: BlockedCandidate[];
  diff: string;
}

export interface PlannerOptions {
  ts: typeof TS;
  nuxtAutoImport: boolean;
  vueI18nEvidenced: boolean;
  /** PHASE 10 (OD-053): applicable repository binding rules for this file. */
  bindingRules?: BindingRulePolicy;
}

export interface PlannerInput {
  path: string;
  bytes: Buffer;
  scopeFile: ScopeFile;
  items: Array<{ candidate: Candidate; key: string }>;
}

const lineCol = (text: string, offset: number): { line: number; column: number } => {
  let line = 1;
  let ls = 0;
  for (let i = text.indexOf("\n"); i !== -1 && i < offset; i = text.indexOf("\n", i + 1)) {
    line += 1;
    ls = i + 1;
  }
  return { line, column: offset - ls + 1 };
};

interface Located {
  element: ElementNode;
  shadowed: Set<string>;
  conflict: string | null;
}

/** Finds the template element owning the candidate span and the template-scope names visible there. */
function locate(template: ElementNode, c: Candidate): Located | null {
  let result: Located | null = null;
  const walk = (el: ElementNode, shadowed: Set<string>): void => {
    if (result) return;
    const own = declaredTemplateNames(el);
    const inner = own.length ? new Set([...shadowed, ...own]) : shadowed;
    const ctx = c.replacementContext.kind;
    if (ctx === "vue-attribute-value" || ctx === "vue-bound-string-literal") {
      const hit = el.props.find((p) => p.loc.start.offset === c.readSpan.start && p.loc.end.offset === c.readSpan.end);
      if (hit) {
        const name = c.replacementContext.attribute ?? "";
        const sameName = el.props.filter((p) => (p.type === NODE.ATTRIBUTE ? p.name === name : p.name === "bind" && p.arg?.type === NODE.SIMPLE_EXPRESSION && p.arg.isStatic && p.arg.content === name));
        const spread = directives(el).some((d) => d.name === "bind" && !d.arg);
        result = { element: el, shadowed: inner, conflict: sameName.length > 1 ? "DUPLICATE_ATTRIBUTE_BINDING" : ctx === "vue-attribute-value" && spread ? "OBJECT_BINDING_ON_ELEMENT" : null };
        return;
      }
    }
    for (const child of el.children) {
      if (child.type === NODE.TEXT && ctx === "vue-text" && child.loc.start.offset <= c.range.start && c.range.end <= child.loc.end.offset) {
        result = { element: el, shadowed: inner, conflict: null };
        return;
      }
      if (child.type === NODE.ELEMENT) walk(child, inner);
      if (result) return;
    }
  };
  walk(template, new Set());
  return result;
}

function interpolationStyle(template: ElementNode, text: string): "spaced" | "compact" {
  let style: "spaced" | "compact" | null = null;
  const walk = (n: TemplateChildNode | ElementNode): void => {
    if (style) return;
    if (n.type === NODE.INTERPOLATION) style = /^\{\{[ \t]/.test(text.slice(n.loc.start.offset, n.loc.end.offset)) ? "spaced" : "compact";
    if (n.type === NODE.ELEMENT) for (const c of n.children) walk(c);
  };
  walk(template);
  return style ?? "spaced";
}

/** Applies non-overlapping edits by concatenating ORIGINAL slices in ascending order (no offset reuse). */
export function applyEdits(text: string, edits: readonly Pick<PlannedEdit, "start" | "end" | "original" | "replacement">[]): { ok: true; text: string } | { ok: false; reason: string } {
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  let out = "";
  let pos = 0;
  for (const e of sorted) {
    if (e.start < pos) return { ok: false, reason: "OVERLAPPING_EDITS" };
    if (e.start > e.end || e.end > text.length) return { ok: false, reason: "EDIT_OUT_OF_BOUNDS" };
    if (text.slice(e.start, e.end) !== e.original) return { ok: false, reason: "SOURCE_SLICE_MISMATCH" };
    out += text.slice(pos, e.start) + e.replacement;
    pos = e.end;
  }
  return { ok: true, text: out + text.slice(pos) };
}

function encode(text: string, bom: boolean): Buffer {
  const body = Buffer.from(text, "utf8");
  return bom ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]) : body;
}

/**
 * Structural verification of a resulting Vue file (used by the planner as a self-check and by the writer after
 * writing): every byte outside the edits is identical; the SFC still parses without new errors; every occurrence edit
 * is exactly one localization call of the expected binding with the expected key at the expected position.
 */
export function verifyResult(beforeText: string, afterText: string, edits: readonly PlannedEdit[], bindingName: string): string[] {
  const problems: string[] = [];
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  let pa = 0;
  let pb = 0;
  const positions = new Map<PlannedEdit, number>();
  for (const e of sorted) {
    const gap = beforeText.slice(pa, e.start);
    if (afterText.slice(pb, pb + gap.length) !== gap) problems.push(`unrelated bytes changed before offset ${e.start}`);
    pb += gap.length;
    positions.set(e, pb);
    if (afterText.slice(pb, pb + e.replacement.length) !== e.replacement) problems.push(`replacement text missing at offset ${e.start}`);
    pb += e.replacement.length;
    pa = e.end;
  }
  if (afterText.slice(pb) !== beforeText.slice(pa) || afterText.length !== pb + (beforeText.length - pa)) problems.push("unrelated trailing bytes changed");
  const before = parseSfc(beforeText);
  const after = parseSfc(afterText);
  if (!after.ok || !after.template) return [...problems, "the resulting SFC does not parse to an analysable template"];
  const beforeErrors = new Set(before.errors);
  for (const e of after.errors) if (!beforeErrors.has(e)) problems.push(`new parse error: ${e}`);
  const isCall = (ast: BabelNode | null | "ERROR", key: string): boolean => {
    if (!ast || ast === "ERROR" || ast.type !== "CallExpression") return false;
    const callee = ast.callee as BabelNode;
    const args = (ast.arguments as BabelNode[] | undefined) ?? [];
    return callee.type === "Identifier" && callee.name === bindingName && args.length === 1 && (args[0] as BabelNode).type === "StringLiteral" && (args[0] as BabelNode).value === key;
  };
  const found = new Set<PlannedEdit>();
  const walk = (n: TemplateChildNode | ElementNode): void => {
    if (n.type === NODE.INTERPOLATION) {
      for (const e of sorted) if (e.kind === "OCCURRENCE" && e.context === "vue-text" && positions.get(e) === n.loc.start.offset && n.loc.end.offset === n.loc.start.offset + e.replacement.length && isCall(expressionAst(n.content), e.key as string)) found.add(e);
    }
    if (n.type === NODE.ELEMENT) {
      for (const d of directives(n)) {
        for (const e of sorted) {
          if (e.kind !== "OCCURRENCE" || !d.exp || !isCall(expressionAst(d.exp), e.key as string)) continue;
          const at = positions.get(e) as number;
          if (e.context === "vue-attribute-value" && d.loc.start.offset === at && d.loc.end.offset === at + e.replacement.length) found.add(e);
          if (e.context === "vue-bound-string-literal" && d.exp.loc.start.offset <= at && at + e.replacement.length <= d.exp.loc.end.offset) found.add(e);
        }
      }
      for (const c of n.children) walk(c);
    }
  };
  walk(after.template);
  for (const e of sorted) if (e.kind === "OCCURRENCE" && !found.has(e)) problems.push(`no ${bindingName}('${String(e.key)}') expression at the replaced ${String(e.context)} (line ${e.line})`);
  return problems;
}

/** Unified diff (current authorized working-tree text → proposed text), 3 context lines, terminators shown as text. */
export function unifiedDiff(path: string, beforeText: string, afterText: string, context = 3): string {
  const a = splitLines(beforeText);
  const b = splitLines(afterText);
  const { hunks } = diffLines(a, b, 100_000);
  if (hunks.length === 0) return "";
  const show = (l: string): string => l.replace(/\r?\n$/, "");
  const noNl = (l: string): boolean => !l.endsWith("\n");
  const out: string[] = [`--- a/${path}`, `+++ b/${path}`];
  let i = 0;
  while (i < hunks.length) {
    let j = i;
    while (j + 1 < hunks.length && (hunks[j + 1] as (typeof hunks)[number]).baseStart - (hunks[j] as (typeof hunks)[number]).baseEnd <= context * 2) j += 1;
    const first = hunks[i] as (typeof hunks)[number];
    const last = hunks[j] as (typeof hunks)[number];
    const aStart = Math.max(0, first.baseStart - context);
    const aEnd = Math.min(a.length, last.baseEnd + context);
    const bStart = first.curStart - (first.baseStart - aStart);
    const bEnd = last.curEnd + (aEnd - last.baseEnd);
    out.push(`@@ -${aStart + 1},${aEnd - aStart} +${bStart + 1},${bEnd - bStart} @@`);
    let ai = aStart;
    for (let k = i; k <= j; k += 1) {
      const h = hunks[k] as (typeof hunks)[number];
      while (ai < h.baseStart) {
        out.push(` ${show(a[ai] as string)}`);
        ai += 1;
      }
      for (let x = h.baseStart; x < h.baseEnd; x += 1) {
        out.push(`-${show(a[x] as string)}`);
        if (noNl(a[x] as string)) out.push("\\ No newline at end of file");
      }
      for (let x = h.curStart; x < h.curEnd; x += 1) {
        out.push(`+${show(b[x] as string)}`);
        if (noNl(b[x] as string)) out.push("\\ No newline at end of file");
      }
      ai = h.baseEnd;
    }
    while (ai < aEnd) {
      out.push(` ${show(a[ai] as string)}`);
      if (noNl(a[ai] as string)) out.push("\\ No newline at end of file");
      ai += 1;
    }
    i = j + 1;
  }
  return out.join("\n") + "\n";
}

/** Plans the edits of one eligible file. Never throws for unsupported content: candidates are blocked with reasons. */
export function planFile(input: PlannerInput, options: PlannerOptions): FilePlan | { error: string; detail: string } {
  const decoded = decodeSource(input.bytes);
  if (!decoded.ok) return { error: "UNSUPPORTED_ENCODING", detail: decoded.reason };
  if (decoded.sha256 !== input.scopeFile.current.sha256) return { error: "SOURCE_CHANGED", detail: "current bytes differ from the Git scope snapshot" };
  const text = decoded.text;
  const blocked: BlockedCandidate[] = [];
  const edits: PlannedEdit[] = [];
  const block = (c: Candidate, reason: string, detail: string, requiredEdit: string | null = null): void => void blocked.push({ candidateId: c.candidateId, path: input.path, line: c.range.startLine, column: c.range.startColumn, reason, detail, requiredEdit });
  const inRange = (start: number, end: number): boolean => input.scopeFile.ranges.some((r) => r.startOffset <= start && end <= r.endOffset);
  let binding: BindingResolution | null = null;
  let sfc: ReturnType<typeof parseSfc> | null = null;
  let style: "spaced" | "compact" = "spaced";
  for (const { candidate: c, key } of input.items) {
    if (c.sourceSha256 !== decoded.sha256 || text.slice(c.range.start, c.range.end) !== c.raw) {
      block(c, "SOURCE_SLICE_MISMATCH", "the candidate's original source slice is not present at its exact range");
      continue;
    }
    if (c.replacementContext.kind === "html-text" || c.replacementContext.kind === "html-attribute-value") {
      block(c, "HTML_REPLACEMENT_MECHANISM_UNRESOLVED", "standard HTML has no established localization runtime in this repository; extraction and JSON export stay available, source replacement is unsupported");
      continue;
    }
    if (!REPLACEMENT_KEY_PATTERN.test(key)) {
      block(c, "KEY_NOT_SAFE_FOR_SOURCE", "the key contains characters that cannot be embedded in a template string literal safely");
      continue;
    }
    if (!inRange(c.range.start, c.range.end)) {
      block(c, "SPAN_OUTSIDE_AUTHORIZED_RANGES", "the candidate span is not inside one authorized changed range");
      continue;
    }
    sfc ??= parseSfc(text);
    if (!sfc.ok || !sfc.template) {
      block(c, "TEMPLATE_NOT_ANALYSABLE", sfc.templateProblem ?? "no analysable template");
      continue;
    }
    if (binding === null) {
      binding = resolveVueBinding(options.ts, text, sfc, { nuxtAutoImport: options.nuxtAutoImport, vueI18nEvidenced: options.vueI18nEvidenced, ...(options.bindingRules ? { rules: options.bindingRules } : {}) });
      style = interpolationStyle(sfc.template, text);
    }
    if (!binding.ok) {
      block(c, `BINDING_${binding.reason}`, binding.detail, binding.requiredEdit);
      continue;
    }
    const loc = locate(sfc.template, c);
    if (!loc) {
      block(c, "OCCURRENCE_NOT_LOCATED", "the occurrence could not be located in the template syntax tree");
      continue;
    }
    if (loc.conflict) {
      block(c, loc.conflict, "the element already binds the same attribute or spreads an object binding; the transformation would change behavior");
      continue;
    }
    const name = binding.name;
    if (loc.shadowed.has(name)) {
      block(c, "BINDING_SHADOWED", `\`${name}\` is shadowed by a v-for / v-slot variable at this occurrence`);
      continue;
    }
    const ctx = c.replacementContext;
    let start: number;
    let end: number;
    let replacement: string;
    if (ctx.kind === "vue-text") {
      const call = `${name}('${key}')`;
      [start, end, replacement] = [c.range.start, c.range.end, style === "spaced" ? `{{ ${call} }}` : `{{${call}}}`];
    } else if (ctx.kind === "vue-attribute-value") {
      const attr = ctx.attribute ?? "";
      const q = ctx.quote ?? "";
      const expected = `${attr}=${q}${c.raw}${q}`;
      [start, end] = [c.readSpan.start, c.readSpan.end];
      if (text.slice(start, end) !== expected || !/^[A-Za-z_][\w:.-]*$/.test(attr)) {
        block(c, "ATTRIBUTE_SYNTAX_UNSUPPORTED", "the attribute is not a plain name=\"value\" pair at the parser coordinates");
        continue;
      }
      if (!inRange(start, end)) {
        block(c, "ATTRIBUTE_SPAN_OUTSIDE_AUTHORIZED_RANGE", "converting the attribute into a binding edits the whole attribute, which is not inside one authorized changed range", `:${attr}="${name}('${key}')"`);
        continue;
      }
      const oq = q === "'" ? "'" : '"';
      const iq = oq === '"' ? "'" : '"';
      replacement = `:${attr}=${oq}${name}(${iq}${key}${iq})${oq}`;
    } else if (ctx.kind === "vue-bound-string-literal") {
      [start, end] = [c.range.start - 1, c.range.end + 1];
      const lq = ctx.quote;
      const oq = ctx.outerQuote;
      if (!lq || !oq || text[start] !== lq || text[end - 1] !== lq) {
        block(c, "BOUND_LITERAL_SYNTAX_UNSUPPORTED", "the bound literal is not a single quoted literal inside a quoted attribute");
        continue;
      }
      if (!inRange(start, end)) {
        block(c, "SPAN_OUTSIDE_AUTHORIZED_RANGES", "the literal including its quotes is not inside one authorized changed range");
        continue;
      }
      const iq = oq === '"' ? "'" : '"';
      replacement = `${name}(${iq}${key}${iq})`;
    } else {
      block(c, "CONTEXT_UNSUPPORTED", `replacement context ${ctx.kind} is not supported`);
      continue;
    }
    const lc = lineCol(text, start);
    edits.push({ kind: "OCCURRENCE", candidateId: c.candidateId, key, context: ctx.kind, start, end, line: lc.line, column: lc.column, original: text.slice(start, end), replacement, insideChangedRange: true });
  }
  if (binding?.ok && edits.length > 0) {
    for (const ins of binding.insertions) {
      const lc = lineCol(text, ins.offset);
      edits.push({ kind: ins.kind, candidateId: null, key: null, context: null, start: ins.offset, end: ins.offset, line: lc.line, column: lc.column, original: "", replacement: ins.text, insideChangedRange: inRange(ins.offset, ins.offset) });
    }
  }
  // Overlap check (insertions at the same point are ordered import → binding and are allowed only for additions).
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 1; i < sorted.length; i += 1) {
    const p = sorted[i - 1] as PlannedEdit;
    const n = sorted[i] as PlannedEdit;
    const bothInsertions = p.start === p.end && n.start === n.end && p.kind !== "OCCURRENCE" && n.kind !== "OCCURRENCE";
    if (n.start < p.end || (n.start === p.start && !bothInsertions)) return { error: "OVERLAPPING_EDITS", detail: `edits at lines ${p.line} and ${n.line} overlap` };
  }
  // Stable order for identical insertion points: import before binding.
  const ordered = edits.sort((a, b) => a.start - b.start || a.end - b.end || (a.kind === "IMPORT_ADDITION" ? -1 : b.kind === "IMPORT_ADDITION" ? 1 : 0));
  const applied = applyEdits(text, ordered);
  if (!applied.ok) return { error: applied.reason, detail: "the planned edits cannot be applied to the original text" };
  const afterText = applied.text;
  const afterBytes = encode(afterText, decoded.bom);
  if (binding?.ok && ordered.some((e) => e.kind === "OCCURRENCE")) {
    const problems = verifyResult(text, afterText, ordered, binding.name);
    if (problems.length) return { error: "RESULT_VERIFICATION_FAILED", detail: problems.slice(0, 5).join("; ") };
  }
  return {
    path: input.path,
    bom: decoded.bom,
    eol: decoded.eol,
    finalNewline: decoded.finalNewline,
    beforeSha256: decoded.sha256,
    afterSha256: sha256(afterBytes),
    beforeText: text,
    afterText,
    afterBytes,
    binding: binding?.ok && edits.length > 0 ? { name: binding.name, source: binding.source, detail: binding.detail } : null,
    edits: ordered,
    blocked,
    diff: edits.length ? unifiedDiff(input.path, text, afterText) : "",
  };
}
