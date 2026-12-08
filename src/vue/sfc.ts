import { ElementTypes, Namespaces, NodeTypes, parse, type AttributeNode, type DirectiveNode, type ElementNode, type ExpressionNode, type RootNode } from "@vue/compiler-dom";

/**
 * Vue Single-File Component parsing (PHASE 04.1, ADR-055).
 *
 * Uses ONLY the official Vue template parser (`@vue/compiler-dom` `parse`,
 * `parseMode: "sfc"`). Nothing is compiled, transformed, bundled, executed or
 * rendered; `<script>` content is never evaluated; template expressions are
 * parsed into syntax trees (Babel, inside the Vue parser) and inspected as data.
 *
 * Coordinates: Vue reports zero-based UTF-16 offsets into the exact string it
 * was given. Callers pass the decoded source text with the BOM already removed
 * (the PHASE 02 convention), so every offset is directly a full-file offset.
 */

export const NODE = Object.freeze({
  ROOT: NodeTypes.ROOT,
  ELEMENT: NodeTypes.ELEMENT,
  TEXT: NodeTypes.TEXT,
  COMMENT: NodeTypes.COMMENT,
  SIMPLE_EXPRESSION: NodeTypes.SIMPLE_EXPRESSION,
  INTERPOLATION: NodeTypes.INTERPOLATION,
  ATTRIBUTE: NodeTypes.ATTRIBUTE,
  DIRECTIVE: NodeTypes.DIRECTIVE,
} as const);
export const TAG_TYPE = Object.freeze({ ELEMENT: ElementTypes.ELEMENT, COMPONENT: ElementTypes.COMPONENT, SLOT: ElementTypes.SLOT, TEMPLATE: ElementTypes.TEMPLATE } as const);
export const NS = Object.freeze({ HTML: Namespaces.HTML, SVG: Namespaces.SVG, MATH_ML: Namespaces.MATH_ML } as const);

export interface SfcBlock {
  type: "template" | "script" | "style" | "custom";
  tag: string;
  /** Whole block (start tag … end tag). */
  start: number;
  end: number;
  /** Block content (between the tags). */
  contentStart: number;
  contentEnd: number;
  startLine: number;
  contentStartLine: number;
  lang: string | null;
  src: string | null;
  setup: boolean;
}

export interface ParsedSfc {
  /** False only when the parser itself threw (no structure available). */
  ok: boolean;
  errors: string[];
  blocks: SfcBlock[];
  /** The single supported `<template>` block element, or null. */
  template: ElementNode | null;
  /** Why the template cannot be analysed (null = analysable or absent). */
  templateProblem: string | null;
  /** True when a script block is TypeScript (template expressions may use TS syntax). */
  typescript: boolean;
}

/** Babel node as returned inside Vue expression nodes (treated as plain data). */
export interface BabelNode {
  type: string;
  start?: number | null;
  end?: number | null;
  loc?: { start: { line: number; column: number } } | null;
  [key: string]: unknown;
}

function staticAttr(el: ElementNode, name: string): string | null {
  const p = el.props.find((x): x is AttributeNode => x.type === NODE.ATTRIBUTE && x.name === name);
  return p ? (p.value?.content ?? "") : null;
}

export function hasStaticAttr(el: ElementNode, name: string): boolean {
  return el.props.some((x) => x.type === NODE.ATTRIBUTE && x.name === name);
}

export function getStaticAttr(el: ElementNode, name: string): string | undefined {
  const v = staticAttr(el, name);
  return v === null ? undefined : v;
}

export function directives(el: ElementNode): DirectiveNode[] {
  return el.props.filter((p): p is DirectiveNode => p.type === NODE.DIRECTIVE);
}

function sanitize(message: string): string {
  return message.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 160);
}

export function parseSfc(text: string): ParsedSfc {
  const errors: string[] = [];
  const base = { parseMode: "sfc" as const, comments: true, whitespace: "preserve" as const };
  let root: RootNode;
  let typescript = false;
  try {
    // Pass 1 (no expression parsing): block structure and script language only.
    const outline = parse(text, { ...base, onError: () => undefined });
    for (const c of outline.children) {
      if (c.type === NODE.ELEMENT && c.tag === "script") {
        const lang = staticAttr(c, "lang");
        if (lang === "ts" || lang === "tsx") typescript = true;
      }
    }
    // Pass 2: full parse with template expressions parsed into syntax trees (data only).
    root = parse(text, { ...base, prefixIdentifiers: true, expressionPlugins: typescript ? ["typescript"] : [], onError: (e) => void errors.push(sanitize(e.message)) });
  } catch (error) {
    return { ok: false, errors: [sanitize(error instanceof Error ? error.message : String(error))], blocks: [], template: null, templateProblem: "SFC_PARSE_FAILED", typescript };
  }
  const blocks: SfcBlock[] = [];
  const templates: ElementNode[] = [];
  for (const c of root.children) {
    if (c.type !== NODE.ELEMENT) continue;
    const type: SfcBlock["type"] = c.tag === "template" ? "template" : c.tag === "script" ? "script" : c.tag === "style" ? "style" : "custom";
    const inner = c.innerLoc ?? null;
    const contentStart = inner ? inner.start.offset : c.loc.end.offset;
    const contentEnd = inner ? inner.end.offset : c.loc.end.offset;
    blocks.push({
      type,
      tag: c.tag,
      start: c.loc.start.offset,
      end: c.loc.end.offset,
      contentStart,
      contentEnd,
      startLine: c.loc.start.line,
      contentStartLine: inner ? inner.start.line : c.loc.end.line,
      lang: staticAttr(c, "lang"),
      src: staticAttr(c, "src"),
      setup: hasStaticAttr(c, "setup"),
    });
    if (type === "template") templates.push(c);
  }
  let templateProblem: string | null = null;
  let template: ElementNode | null = null;
  if (templates.length > 1) templateProblem = "MULTIPLE_TEMPLATE_BLOCKS";
  else if (templates.length === 1) {
    const t = templates[0] as ElementNode;
    const lang = staticAttr(t, "lang");
    if (staticAttr(t, "src") !== null) templateProblem = "EXTERNAL_TEMPLATE_SRC";
    else if (lang !== null && lang !== "html") templateProblem = `TEMPLATE_LANG_UNSUPPORTED:${lang.slice(0, 20)}`;
    else if (directives(t).length > 0) templateProblem = "TEMPLATE_BLOCK_DIRECTIVES";
    else template = t;
  }
  return { ok: true, errors, blocks, template, templateProblem, typescript };
}

/** Babel AST of a Vue expression: null = not parsed (v-for, static), "ERROR" = expression parse error. */
export function expressionAst(exp: ExpressionNode | undefined): BabelNode | null | "ERROR" {
  if (!exp || exp.type !== NODE.SIMPLE_EXPRESSION) return null;
  const ast = (exp as { ast?: unknown }).ast;
  if (ast === false) return "ERROR";
  if (ast === null) return { type: "Identifier", name: exp.content.trim(), start: 1, end: 1 + exp.content.trim().length };
  if (ast === undefined || typeof ast !== "object") return null;
  return ast as BabelNode;
}

const SKIP_KEYS = new Set(["loc", "start", "end", "extra", "leadingComments", "trailingComments", "innerComments", "range"]);

export function babelChildren(n: BabelNode): BabelNode[] {
  const out: BabelNode[] = [];
  for (const [k, v] of Object.entries(n)) {
    if (SKIP_KEYS.has(k) || v === null || typeof v !== "object") continue;
    if (Array.isArray(v)) {
      for (const x of v) if (x && typeof x === "object" && typeof (x as BabelNode).type === "string") out.push(x as BabelNode);
    } else if (typeof (v as BabelNode).type === "string") out.push(v as BabelNode);
  }
  return out;
}

/** Depth-bounded pre-order walk; `visit` returning false skips the node's children. Returns false when the bound was hit. */
export function walkBabel(root: BabelNode, visit: (n: BabelNode, parent: BabelNode | null) => boolean | void, maxDepth = 200): boolean {
  let complete = true;
  const rec = (n: BabelNode, parent: BabelNode | null, depth: number): void => {
    if (depth > maxDepth) {
      complete = false;
      return;
    }
    if (visit(n, parent) === false) return;
    for (const c of babelChildren(n)) rec(c, n, depth + 1);
  };
  rec(root, null, 0);
  return complete;
}

/** Static string value of a literal node (string literal or template literal without substitutions). */
export function literalString(n: BabelNode): string | null {
  if (n.type === "StringLiteral" && typeof n.value === "string") return n.value;
  if (n.type === "TemplateLiteral" && Array.isArray(n.expressions) && n.expressions.length === 0 && Array.isArray(n.quasis) && n.quasis.length === 1) {
    const cooked = ((n.quasis[0] as BabelNode).value as { cooked?: string | null } | undefined)?.cooked;
    return typeof cooked === "string" ? cooked : null;
  }
  return null;
}

/** Names declared by a binding pattern (Identifier, Object/Array patterns, defaults, rest). */
export function patternNames(n: BabelNode | null | undefined, out: string[] = []): string[] {
  if (!n) return out;
  if (n.type === "Identifier" && typeof n.name === "string") out.push(n.name);
  else if (n.type === "ObjectPattern") for (const p of (n.properties as BabelNode[]) ?? []) patternNames(p.type === "RestElement" ? (p.argument as BabelNode) : (p.value as BabelNode), out);
  else if (n.type === "ArrayPattern") for (const e of (n.elements as Array<BabelNode | null>) ?? []) patternNames(e, out);
  else if (n.type === "AssignmentPattern") patternNames(n.left as BabelNode, out);
  else if (n.type === "RestElement") patternNames(n.argument as BabelNode, out);
  return out;
}

/** Template-scope names introduced by `v-for` aliases and `v-slot` props on an element (shadow outer bindings). */
export function declaredTemplateNames(el: ElementNode): string[] {
  const names: string[] = [];
  for (const d of directives(el)) {
    if (d.name === "for" && d.exp && d.exp.type === NODE.SIMPLE_EXPRESSION) {
      const m = /^([\s\S]*?)\s+(?:in|of)\s+[\s\S]*$/.exec(d.exp.content);
      // Over-approximation on purpose: every identifier-like token of the alias part is treated as declared.
      for (const id of (m?.[1] ?? "").match(/[A-Za-z_$][\w$]*/g) ?? []) names.push(id);
    } else if (d.name === "slot" && d.exp) {
      const ast = expressionAst(d.exp);
      if (ast && ast !== "ERROR" && ast.type === "ArrowFunctionExpression") for (const p of (ast.params as BabelNode[]) ?? []) patternNames(p, names);
      else if (d.exp.type === NODE.SIMPLE_EXPRESSION) for (const id of d.exp.content.match(/[A-Za-z_$][\w$]*/g) ?? []) names.push(id);
    }
  }
  return names;
}

export const VUE_I18N_GLOBAL_FUNCTIONS = new Set(["$t", "$tc", "$te", "$tm", "$rt", "$d", "$n"]);
export const VUE_I18N_KEY_FUNCTIONS = new Set(["t", "tc", "te", "tm"]);
export const VUE_I18N_COMPOSER_KEYS = new Set(["t", "tc", "te", "tm", "rt", "d", "n"]);
export const I18N_T_COMPONENTS = new Set(["i18n-t", "I18nT"]);

/**
 * Local names bound to vue-i18n composer functions by destructuring `useI18n(...)` in a script text
 * (`const { t } = useI18n()`, `const { t: translate } = useI18n()`). Labelling aid for template
 * expressions only; key recognition uses the TypeScript-parser analysis of the key index.
 */
export function composerBindingsInScript(script: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of script.matchAll(/\{([^{}]{1,400})\}\s*=\s*useI18n\s*\(/g)) {
    for (const part of (m[1] as string).split(",")) {
      const p = /^\s*([A-Za-z_$][\w$]*)\s*(?::\s*([A-Za-z_$][\w$]*))?\s*$/.exec(part.replace(/=.*$/s, ""));
      if (!p) continue;
      const key = p[1] as string;
      if (VUE_I18N_COMPOSER_KEYS.has(key)) out.set(p[2] ?? key, key);
    }
  }
  return out;
}

export type { AttributeNode, DirectiveNode, ElementNode };
