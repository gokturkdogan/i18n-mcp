import { posix } from "node:path";
import type * as TS from "typescript";
import type { DiscoveredFile, GitFileState } from "./inventory.js";
import { isResourceModulePath, resourcePathContext } from "./inventory.js";
import type { ElementNode, SimpleExpressionNode, TemplateChildNode } from "@vue/compiler-dom";
import { declaredTemplateNames, directives, expressionAst, getStaticAttr, I18N_T_COMPONENTS, literalString, NODE, parseSfc, walkBabel, type BabelNode } from "../vue/sfc.js";
import { packageOf } from "./frameworks.js";
import { isAliasSpecifier } from "./nuxt.js";

/**
 * Existing Localization Key Index (REPOSITORY_INTELLIGENCE §6–§8).
 *
 * Static analysis only: the TypeScript compiler's PARSER (`createSourceFile`,
 * `parseJsonText`) turns text into syntax trees. No program, type checker,
 * module resolution, transpilation or evaluation is used; repository code and
 * resource files are never executed or loaded as modules.
 *
 * Key recognition is confirmed only through import provenance from a
 * supported library (i18next family, next-intl, ngx-translate) and scope-aware
 * bindings. Anything else that looks like localization is reported as a
 * heuristic candidate, never as a confirmed key. Unresolvable key expressions
 * become dynamic patterns (prefix/suffix kept), never invented values.
 */

type TSModule = typeof TS;
export type KeyMechanism = "i18next" | "next-intl" | "ngx-translate" | "vue-i18n";
export type ObservationKind = "definition" | "usage" | "constant";
export type Detection =
  | "resource-json"
  | "resource-module"
  | "call-literal"
  | "constant"
  | "imported-constant"
  | "finite-enumeration"
  | "conditional"
  | "jsx-trans"
  | "template-pipe"
  | "key-constant-container"
  | "template-call"
  | "component-keypath"
  | "template-directive";
export type NamespaceStatus = "RESOLVED" | "DEFAULT" | "UNRESOLVED" | "PATH_CONVENTION" | "NOT_APPLICABLE";

export interface Observation {
  key: string;
  kind: ObservationKind;
  path: string;
  line: number;
  detection: Detection;
  mechanism: KeyMechanism | null;
  namespace: string | null;
  namespaceStatus: NamespaceStatus;
  language: string | null;
  gitState: GitFileState;
  confidence: "CONFIRMED" | "PATTERN";
  /** Resource leaf reached through object nesting (path segments joined with "."). */
  nested: boolean;
}

export interface DynamicPattern {
  path: string;
  line: number;
  mechanism: KeyMechanism;
  namespace: string | null;
  namespaceStatus: NamespaceStatus;
  prefix: string;
  suffix: string;
  /** Static literal text that must appear, in order, between prefix and suffix (template/concatenation middles). */
  infix?: string[];
  reason: "TEMPLATE_LITERAL" | "CONCATENATION" | "UNKNOWN_VARIABLE" | "FUNCTION_RESULT" | "UNRESOLVED_IMPORTED_CONSTANT" | "UNSUPPORTED_EXPRESSION" | "NON_LITERAL_TEMPLATE_PIPE";
}

const MEANINGFUL_TEXT = /[\p{L}\p{N}]/u;

/**
 * UNBOUNDED: no static prefix, no static suffix and no static middle text containing a letter or digit — the
 * expression could produce any key. Everything else is BOUNDED (it can only produce keys with that static text).
 */
export function isUnboundedPattern(d: Pick<DynamicPattern, "prefix" | "suffix" | "infix">): boolean {
  return d.prefix === "" && d.suffix === "" && !(d.infix ?? []).some((x) => MEANINGFUL_TEXT.test(x));
}

/** Whether a dynamic pattern can produce `text`: prefix, suffix and every middle literal in order (sound: static text only). */
export function patternMatches(d: Pick<DynamicPattern, "prefix" | "suffix" | "infix">, text: string): boolean {
  if (text.length < d.prefix.length + d.suffix.length || !text.startsWith(d.prefix) || !text.endsWith(d.suffix)) return false;
  const middle = text.slice(d.prefix.length, text.length - d.suffix.length);
  let at = 0;
  for (const part of d.infix ?? []) {
    const found = middle.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return true;
}

const MAX_INFIX_PARTS = 8;

/** Prefix / suffix / ordered middle literals of a template or concatenation whose `null` pieces are non-constant. */
function patternOfPieces(pieces: ReadonlyArray<string | null>): { prefix: string; suffix: string; infix?: string[] } {
  const first = pieces.indexOf(null);
  const last = pieces.lastIndexOf(null);
  const infix: string[] = [];
  let cur = "";
  for (const piece of pieces.slice(first + 1, last)) {
    if (piece === null) {
      if (cur !== "") infix.push(cur.slice(0, MAX_PATTERN_TEXT));
      cur = "";
    } else cur += piece;
  }
  if (cur !== "") infix.push(cur.slice(0, MAX_PATTERN_TEXT));
  const out = { prefix: pieces.slice(0, first).join("").slice(0, MAX_PATTERN_TEXT), suffix: pieces.slice(last + 1).join("").slice(-MAX_PATTERN_TEXT) };
  // Fewer middle parts is still sound (a necessary subsequence); keep the first ones.
  return infix.length ? { ...out, infix: infix.slice(0, MAX_INFIX_PARTS) } : out;
}

export interface HeuristicCall {
  path: string;
  line: number;
  source: string;
  name: string;
  key: string | null;
}

export interface I18nConfig {
  path: string;
  line: number;
  /** null = present but not statically resolvable */
  nsSeparator?: string | false | null;
  keySeparator?: string | false | null;
  defaultNS?: string | null;
}

type ConstValue = { kind: "string"; value: string } | { kind: "object"; props: Map<string, ConstValue>; complete: boolean };
type NsInfo = { ns: string | null; status: "RESOLVED" | "DEFAULT" | "UNRESOLVED" };
type Binding =
  | { kind: "translator"; mech: KeyMechanism; ns: NsInfo }
  | { kind: "host"; mech: KeyMechanism; ns: NsInfo }
  | { kind: "factory"; mech: KeyMechanism; name: string }
  | { kind: "trans" }
  | { kind: "ngxType" }
  | { kind: "tfunctionType" }
  | { kind: "const"; value: ConstValue }
  | { kind: "import"; module: string; name: string }
  | { kind: "nuxtApp" }
  /** A block-scoped `const` whose initializer is not a constant value: its key parts are analysed in its own scope. */
  | { kind: "keyExpr"; init: TS.Expression; scope: Scope }
  | { kind: "shadow" };

type KeyPart =
  | { kind: "literal"; value: string; detection: Detection; container?: { values: string[]; path: string; line: number } }
  | { kind: "pattern"; prefix: string; suffix: string; infix?: string[]; reason: DynamicPattern["reason"] }
  | { kind: "deferred"; module: string; name: string; members: string[]; dynamicIndex: boolean };

interface Deferred {
  fromPath: string;
  line: number;
  part: Extract<KeyPart, { kind: "deferred" }>;
  mech: KeyMechanism;
  ns: NsInfo;
}

interface DeferredHostCall {
  fromPath: string;
  line: number;
  module: string;
  name: string;
  parts: KeyPart[];
}

interface FileAnalysis {
  path: string;
  gitState: GitFileState;
  imports: string[];
  observations: Observation[];
  dynamic: DynamicPattern[];
  heuristics: HeuristicCall[];
  exports: Map<string, ConstValue>;
  instanceExports: Set<string>;
  deferred: Deferred[];
  hostCalls: DeferredHostCall[];
  configs: I18nConfig[];
  inlineTemplates: Array<{ text: string; line: number }>;
  parseError: boolean;
  analysisFailed: boolean;
  resourceProblems: string[];
  /** Runtime message loading (`setLocaleMessage`/`mergeLocaleMessage`): detected as data, never executed. */
  runtimeLoaders?: RuntimeLoader[];
  /** `<script setup>` top-level bindings visible to a Vue template. */
  setupBindings?: { translators: Map<string, KeyMechanism>; consts: Map<string, ConstValue>; imports: Map<string, { module: string; name: string }> };
  /** Unresolved alias imports (Nuxt `~/`, `@/`, `#…`). */
  unresolvedAliases?: Array<{ line: number; spec: string; reason: string }>;
}

export interface RuntimeLoader {
  path: string;
  line: number;
  method: string;
}

export interface ScriptOptions {
  /** Path used only to choose the TypeScript script kind (Vue blocks: by `lang`). */
  kindPath?: string;
  /** Nuxt + @nuxtjs/i18n evidence for the file's application: `useI18n`/`useNuxtApp` may be auto-imported. */
  nuxtAutoImports?: boolean;
  /** vue-i18n / @nuxtjs/i18n evidenced for the application (global `$t`, `this.$t`, `this.$i18n`). */
  vueI18n?: boolean;
  /** Collect `<script setup>` top-level bindings for the template. */
  collectSetupBindings?: boolean;
}

const VUE_KEY_FUNCTIONS = new Set(["t", "tc", "te", "tm"]);
const VUE_GLOBAL_KEY_FUNCTIONS = new Set(["$t", "$tc", "$te", "$tm"]);

const I18NEXT_HOOK_MODULES = new Set(["react-i18next", "next-i18next"]);
const HEURISTIC_NAME = /^(t|tr|translate|translation|localize|localise|i18n|gettext|getText|l10n|getLocalization|getLocalized\w*|getTranslation|translate\w+)$/i;
const LOC_MODULE = /(i18n|l10n|locali[sz]|translat)/i;
const MAX_DEPTH = 32;
const MAX_PATTERN_TEXT = 200;

function scriptKind(ts: TSModule, path: string): TS.ScriptKind {
  if (/\.tsx$/i.test(path)) return ts.ScriptKind.TSX;
  if (/\.(ts|mts|cts)$/i.test(path)) return ts.ScriptKind.TS;
  if (/\.jsx$/i.test(path)) return ts.ScriptKind.JSX;
  return ts.ScriptKind.JS;
}

function parseDiagnosticsOf(sf: TS.SourceFile): number {
  return ((sf as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics ?? []).length;
}

function unwrap(ts: TSModule, e: TS.Expression): TS.Expression {
  let cur = e;
  for (;;) {
    if (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isNonNullExpression(cur) || ts.isTypeAssertionExpression(cur) || ts.isSatisfiesExpression(cur) || ts.isAwaitExpression(cur)) cur = cur.expression;
    else return cur;
  }
}

function propName(ts: TSModule, n: TS.PropertyName | TS.MemberName): string | null {
  if (ts.isIdentifier(n) || ts.isPrivateIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  return null;
}

class Scope {
  private readonly names = new Map<string, Binding>();
  constructor(readonly parent: Scope | null) {}
  set(name: string, b: Binding): void {
    this.names.set(name, b);
  }
  get(name: string): Binding | undefined {
    return this.names.get(name) ?? this.parent?.get(name);
  }
  hasOwn(name: string): boolean {
    return this.names.has(name);
  }
  own(): Array<[string, Binding]> {
    return [...this.names.entries()];
  }
}

/** Pass 1: one script file. */
export function analyzeScript(ts: TSModule, file: Pick<DiscoveredFile, "path" | "text" | "gitState">, opts: ScriptOptions = {}): FileAnalysis {
  const a: FileAnalysis = {
    path: file.path,
    gitState: file.gitState,
    imports: [],
    observations: [],
    dynamic: [],
    heuristics: [],
    exports: new Map(),
    instanceExports: new Set(),
    deferred: [],
    hostCalls: [],
    configs: [],
    inlineTemplates: [],
    parseError: false,
    analysisFailed: false,
    resourceProblems: [],
    runtimeLoaders: [],
  };
  const sf = ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest, false, scriptKind(ts, opts.kindPath ?? file.path));
  a.parseError = parseDiagnosticsOf(sf) > 0;
  const lineOf = (n: TS.Node): number => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const classMembers: Array<Map<string, Binding>> = [];

  // ---------- constant evaluation (no execution: literals and references to resolved constants only)
  const evalConst = (e: TS.Expression, scope: Scope, depth = 0): ConstValue | null => {
    if (depth > MAX_DEPTH) return null;
    const x = unwrap(ts, e);
    if (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) return { kind: "string", value: x.text };
    if (ts.isIdentifier(x)) {
      const b = scope.get(x.text);
      return b?.kind === "const" ? b.value : null;
    }
    if (ts.isPropertyAccessExpression(x)) {
      const base = evalConst(x.expression, scope, depth + 1);
      return base?.kind === "object" ? (base.props.get(x.name.text) ?? null) : null;
    }
    if (ts.isElementAccessExpression(x)) {
      const base = evalConst(x.expression, scope, depth + 1);
      const idx = evalConst(x.argumentExpression, scope, depth + 1);
      return base?.kind === "object" && idx?.kind === "string" ? (base.props.get(idx.value) ?? null) : null;
    }
    if (ts.isTemplateExpression(x)) {
      let s = x.head.text;
      for (const span of x.templateSpans) {
        const v = evalConst(span.expression, scope, depth + 1);
        if (v?.kind !== "string") return null;
        s += v.value + span.literal.text;
      }
      return { kind: "string", value: s };
    }
    if (ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const l = evalConst(x.left, scope, depth + 1);
      const r = evalConst(x.right, scope, depth + 1);
      return l?.kind === "string" && r?.kind === "string" ? { kind: "string", value: l.value + r.value } : null;
    }
    if (ts.isObjectLiteralExpression(x)) {
      const props = new Map<string, ConstValue>();
      let complete = true;
      for (const p of x.properties) {
        if (ts.isPropertyAssignment(p)) {
          const name = propName(ts, p.name);
          const v = name === null ? null : evalConst(p.initializer, scope, depth + 1);
          if (name === null || v === null) complete = false;
          else props.set(name, v);
        } else if (ts.isShorthandPropertyAssignment(p)) {
          const v = evalConst(p.name, scope, depth + 1);
          if (v) props.set(p.name.text, v);
          else complete = false;
        } else complete = false;
      }
      return { kind: "object", props, complete };
    }
    return null;
  };

  // ---------- key argument analysis
  const keyParts = (e: TS.Expression, scope: Scope, depth = 0): KeyPart[] => {
    const x = unwrap(ts, e);
    if (depth > MAX_DEPTH) return [{ kind: "pattern", prefix: "", suffix: "", reason: "UNSUPPORTED_EXPRESSION" }];
    if (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) return [{ kind: "literal", value: x.text, detection: "call-literal" }];
    if (ts.isConditionalExpression(x)) return [...keyParts(x.whenTrue, scope, depth + 1), ...keyParts(x.whenFalse, scope, depth + 1)].map((p) => (p.kind === "literal" && p.detection === "call-literal" ? { ...p, detection: "conditional" as const } : p));
    if (ts.isBinaryExpression(x) && (x.operatorToken.kind === ts.SyntaxKind.BarBarToken || x.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)) {
      return [...keyParts(x.left, scope, depth + 1), ...keyParts(x.right, scope, depth + 1)];
    }
    if (ts.isArrayLiteralExpression(x)) return x.elements.flatMap((el) => keyParts(el, scope, depth + 1));
    const value = evalConst(x, scope);
    if (value?.kind === "string") return [{ kind: "literal", value: value.value, detection: ts.isTemplateExpression(x) || ts.isBinaryExpression(x) ? "call-literal" : "constant" }];
    // A `const` alias (`const k = ok ? 'a.b' : 'a.c'`, `const k = \`error.${code}.title\``): never reassigned, so its
    // initializer's finite values / static text are deterministic evidence (analysed, never executed).
    if (ts.isIdentifier(x)) {
      const alias = scope.get(x.text);
      if (alias?.kind === "keyExpr") return keyParts(alias.init, alias.scope, depth + 1).map((p) => (p.kind === "literal" && p.detection === "call-literal" ? { ...p, detection: "constant" as const } : p));
    }
    // Member of a constant container: also index the container's other string values (localization constants).
    const rootIdent = (n: TS.Expression): TS.Identifier | null => {
      const u = unwrap(ts, n);
      if (ts.isIdentifier(u)) return u;
      if (ts.isPropertyAccessExpression(u) || ts.isElementAccessExpression(u)) return rootIdent(u.expression);
      return null;
    };
    const memberChain = (n: TS.Expression): { members: string[]; dynamicIndex: boolean } | null => {
      const u = unwrap(ts, n);
      if (ts.isIdentifier(u)) return { members: [], dynamicIndex: false };
      if (ts.isPropertyAccessExpression(u)) {
        const inner = memberChain(u.expression);
        return inner && !inner.dynamicIndex ? { members: [...inner.members, u.name.text], dynamicIndex: false } : null;
      }
      if (ts.isElementAccessExpression(u)) {
        const inner = memberChain(u.expression);
        if (!inner || inner.dynamicIndex) return null;
        const idx = evalConst(u.argumentExpression, scope);
        return idx?.kind === "string" ? { members: [...inner.members, idx.value], dynamicIndex: false } : { members: inner.members, dynamicIndex: true };
      }
      return null;
    };
    const root = rootIdent(x);
    if (root && (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x) || ts.isIdentifier(x))) {
      const b = scope.get(root.text);
      const chain = memberChain(x);
      if (b?.kind === "import" && chain && (packageOf(b.module) === null || isAliasSpecifier(b.module))) return [{ kind: "deferred", module: b.module, name: b.name, members: chain.members, dynamicIndex: chain.dynamicIndex }];
      if (b?.kind === "import") return [{ kind: "pattern", prefix: "", suffix: "", reason: "UNRESOLVED_IMPORTED_CONSTANT" }];
      if (b?.kind === "const" && chain) {
        let cur: ConstValue | undefined = b.value;
        for (const m of chain.members) cur = cur?.kind === "object" ? cur.props.get(m) : undefined;
        if (chain.dynamicIndex && cur?.kind === "object") {
          const values = [...cur.props.values()].filter((v): v is { kind: "string"; value: string } => v.kind === "string").map((v) => v.value);
          if (values.length > 0 && cur.complete) return values.map((v) => ({ kind: "literal" as const, value: v, detection: "finite-enumeration" as const }));
        }
      }
    }
    if (ts.isTemplateExpression(x) || (ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.PlusToken)) {
      const pieces: Array<string | null> = [];
      const flatten = (n: TS.Expression): void => {
        const u = unwrap(ts, n);
        if (ts.isBinaryExpression(u) && u.operatorToken.kind === ts.SyntaxKind.PlusToken) {
          flatten(u.left);
          flatten(u.right);
        } else {
          const v = evalConst(u, scope);
          pieces.push(v?.kind === "string" ? v.value : null);
        }
      };
      if (ts.isTemplateExpression(x)) {
        pieces.push(x.head.text);
        for (const span of x.templateSpans) {
          const v = evalConst(span.expression, scope);
          pieces.push(v?.kind === "string" ? v.value : null, span.literal.text);
        }
      } else flatten(x);
      return [{ kind: "pattern", ...patternOfPieces(pieces), reason: ts.isTemplateExpression(x) ? "TEMPLATE_LITERAL" : "CONCATENATION" }];
    }
    if (ts.isCallExpression(x)) return [{ kind: "pattern", prefix: "", suffix: "", reason: "FUNCTION_RESULT" }];
    if (ts.isIdentifier(x) || ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) return [{ kind: "pattern", prefix: "", suffix: "", reason: "UNKNOWN_VARIABLE" }];
    return [{ kind: "pattern", prefix: "", suffix: "", reason: "UNSUPPORTED_EXPRESSION" }];
  };

  const containerOf = (e: TS.Expression, scope: Scope): ConstValue | null => {
    // The root constant object of a member expression such as KEYS.checkout.title.
    let u = unwrap(ts, e);
    while (ts.isPropertyAccessExpression(u) || ts.isElementAccessExpression(u)) u = unwrap(ts, u.expression);
    if (!ts.isIdentifier(u) || u === unwrap(ts, e)) return null;
    const b = scope.get(u.text);
    return b?.kind === "const" && b.value.kind === "object" ? b.value : null;
  };

  const stringLeaves = (v: ConstValue, out: string[] = [], depth = 0): string[] => {
    if (depth > MAX_DEPTH) return out;
    if (v.kind === "string") out.push(v.value);
    else for (const c of v.props.values()) stringLeaves(c, out, depth + 1);
    return out;
  };

  const record = (parts: KeyPart[], node: TS.Node, mech: KeyMechanism, ns: NsInfo, detectionOverride?: Detection): void => {
    const line = lineOf(node);
    for (const p of parts) {
      if (p.kind === "literal") {
        a.observations.push({ key: p.value, kind: "usage", path: a.path, line, detection: detectionOverride ?? p.detection, mechanism: mech, namespace: ns.ns, namespaceStatus: ns.status, language: null, gitState: a.gitState, confidence: "CONFIRMED", nested: false });
      } else if (p.kind === "pattern") {
        a.dynamic.push({ path: a.path, line, mechanism: mech, namespace: ns.ns, namespaceStatus: ns.status, prefix: p.prefix, suffix: p.suffix, ...(p.infix ? { infix: p.infix } : {}), reason: p.reason });
      } else a.deferred.push({ fromPath: a.path, line, part: p, mech, ns });
    }
  };

  const recordKeyArg = (arg: TS.Expression | undefined, node: TS.Node, mech: KeyMechanism, ns: NsInfo, scope: Scope, options?: TS.Expression): void => {
    if (!arg) return;
    let effectiveNs = ns;
    if (options && mech === "i18next") {
      const o = unwrap(ts, options);
      if (ts.isObjectLiteralExpression(o)) {
        const nsProp = o.properties.find((p): p is TS.PropertyAssignment | TS.ShorthandPropertyAssignment => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && propName(ts, p.name) === "ns");
        if (nsProp) {
          const v = ts.isPropertyAssignment(nsProp) ? evalConst(nsProp.initializer, scope) : evalConst(nsProp.name, scope);
          effectiveNs = v?.kind === "string" ? { ns: v.value, status: "RESOLVED" } : { ns: null, status: "UNRESOLVED" };
        }
      }
    }
    record(keyParts(arg, scope), node, mech, effectiveNs);
    const container = containerOf(arg, scope);
    if (container) {
      const line = lineOf(node);
      for (const v of stringLeaves(container)) {
        a.observations.push({ key: v, kind: "constant", path: a.path, line, detection: "key-constant-container", mechanism: mech, namespace: effectiveNs.ns, namespaceStatus: effectiveNs.status, language: null, gitState: a.gitState, confidence: "CONFIRMED", nested: false });
      }
    }
  };

  const nsFromArg = (arg: TS.Expression | undefined, scope: Scope, mech: KeyMechanism): NsInfo => {
    if (!arg) return { ns: null, status: "DEFAULT" };
    const x = unwrap(ts, arg);
    if (ts.isArrayLiteralExpression(x)) return nsFromArg(x.elements[0], scope, mech);
    if (mech === "next-intl" && ts.isObjectLiteralExpression(x)) {
      const p = x.properties.find((q) => ts.isPropertyAssignment(q) && propName(ts, q.name) === "namespace");
      if (!p) return { ns: null, status: "DEFAULT" };
      const v = evalConst((p as TS.PropertyAssignment).initializer, scope);
      return v?.kind === "string" ? { ns: v.value, status: "RESOLVED" } : { ns: null, status: "UNRESOLVED" };
    }
    const v = evalConst(x, scope);
    return v?.kind === "string" ? { ns: v.value, status: "RESOLVED" } : { ns: null, status: "UNRESOLVED" };
  };

  /** Root identifier binding of a call chain such as `i18next.use(a).use(b)`. */
  const chainRoot = (e: TS.Expression, scope: Scope): Binding | undefined => {
    let u = unwrap(ts, e);
    for (let i = 0; i < 20; i += 1) {
      if (ts.isCallExpression(u) && ts.isPropertyAccessExpression(u.expression) && ["use", "createInstance", "cloneInstance"].includes(u.expression.name.text)) u = unwrap(ts, u.expression.expression);
      else break;
    }
    return ts.isIdentifier(u) ? scope.get(u.text) : undefined;
  };

  /** Binding of a vue-i18n receiver expression: identifier, `useI18n()`, `useNuxtApp()`, `x.$i18n`, `this.$i18n`. */
  const vueHost = (e: TS.Expression, scope: Scope): Binding | undefined => {
    const u = unwrap(ts, e);
    if (ts.isIdentifier(u)) return scope.get(u.text);
    if (ts.isCallExpression(u)) return bindingFromInit(u, scope) ?? undefined;
    if (ts.isPropertyAccessExpression(u) && u.name.text === "$i18n") {
      const inner = vueHost(u.expression, scope);
      if (inner?.kind === "nuxtApp" || (u.expression.kind === ts.SyntaxKind.ThisKeyword && opts.vueI18n)) return { kind: "host", mech: "vue-i18n", ns: { ns: null, status: "DEFAULT" } };
    }
    return undefined;
  };

  const bindingFromInit = (init: TS.Expression, scope: Scope): Binding | null => {
    const x = unwrap(ts, init);
    if (ts.isCallExpression(x)) {
      const callee = unwrap(ts, x.expression);
      if (ts.isIdentifier(callee)) {
        const b = scope.get(callee.text);
        if (b?.kind === "factory" && b.name === "useTranslation") return { kind: "host", mech: "i18next", ns: nsFromArg(x.arguments[0], scope, "i18next") };
        if (b?.kind === "factory" && (b.name === "useTranslations" || b.name === "getTranslations")) return { kind: "translator", mech: "next-intl", ns: nsFromArg(x.arguments[0], scope, "next-intl") };
        // vue-i18n composer: explicit import, or Nuxt auto-import only with @nuxtjs/i18n evidence and no local binding of the name.
        if ((b?.kind === "factory" && b.name === "useI18n") || (b === undefined && callee.text === "useI18n" && opts.nuxtAutoImports)) return { kind: "host", mech: "vue-i18n", ns: { ns: null, status: "DEFAULT" } };
        if ((b?.kind === "factory" && b.name === "useNuxtApp") || (b === undefined && callee.text === "useNuxtApp" && opts.nuxtAutoImports)) return { kind: "nuxtApp" };
        if (callee.text === "inject" && x.arguments[0] && ts.isIdentifier(unwrap(ts, x.arguments[0]))) {
          const t = scope.get((unwrap(ts, x.arguments[0]) as TS.Identifier).text);
          if (t?.kind === "ngxType") return { kind: "host", mech: "ngx-translate", ns: { ns: null, status: "DEFAULT" } };
        }
      }
      if (ts.isPropertyAccessExpression(callee)) {
        const root = chainRoot(callee.expression, scope);
        if (root?.kind === "host" && root.mech === "i18next") {
          if (callee.name.text === "getFixedT") return { kind: "translator", mech: "i18next", ns: nsFromArg(x.arguments[1], scope, "i18next") };
          if (["createInstance", "cloneInstance", "use"].includes(callee.name.text)) return { kind: "host", mech: "i18next", ns: { ns: null, status: "DEFAULT" } };
        }
      }
      return null;
    }
    if (ts.isIdentifier(x)) {
      const b = scope.get(x.text);
      if (b && (b.kind === "translator" || b.kind === "host")) return b;
    }
    if (ts.isPropertyAccessExpression(x) && x.name.text === "t") {
      const root = chainRoot(x.expression, scope);
      if (root?.kind === "host" && root.mech === "i18next") return { kind: "translator", mech: "i18next", ns: root.ns };
    }
    if (ts.isPropertyAccessExpression(x)) {
      const host = vueHost(x.expression, scope);
      if (x.name.text === "$i18n" && (host?.kind === "nuxtApp" || (x.expression.kind === ts.SyntaxKind.ThisKeyword && opts.vueI18n))) return { kind: "host", mech: "vue-i18n", ns: { ns: null, status: "DEFAULT" } };
      if (VUE_KEY_FUNCTIONS.has(x.name.text) && host?.kind === "host" && host.mech === "vue-i18n") return { kind: "translator", mech: "vue-i18n", ns: host.ns };
    }
    const v = evalConst(x, scope);
    return v ? { kind: "const", value: v } : null;
  };

  const declareNames = (name: TS.BindingName, scope: Scope, b: Binding | null): void => {
    if (ts.isIdentifier(name)) {
      scope.set(name.text, b ?? { kind: "shadow" });
      return;
    }
    if (ts.isObjectBindingPattern(name)) {
      for (const el of name.elements) {
        const key = el.propertyName ? propName(ts, el.propertyName) : ts.isIdentifier(el.name) ? el.name.text : null;
        if (b?.kind === "host" && b.mech === "vue-i18n" && key !== null && VUE_KEY_FUNCTIONS.has(key)) declareNames(el.name, scope, { kind: "translator", mech: "vue-i18n", ns: b.ns });
        else if (b?.kind === "nuxtApp" && key === "$i18n") declareNames(el.name, scope, { kind: "host", mech: "vue-i18n", ns: { ns: null, status: "DEFAULT" } });
        else if (b?.kind === "host" && b.mech === "i18next" && key === "t") declareNames(el.name, scope, { kind: "translator", mech: "i18next", ns: b.ns });
        else if (b?.kind === "host" && b.mech === "i18next" && key === "i18n") declareNames(el.name, scope, { kind: "host", mech: "i18next", ns: { ns: null, status: "DEFAULT" } });
        else if (b?.kind === "const" && b.value.kind === "object" && key !== null && b.value.props.has(key)) declareNames(el.name, scope, { kind: "const", value: b.value.props.get(key) as ConstValue });
        else declareNames(el.name, scope, null);
      }
      return;
    }
    name.elements.forEach((el, i) => {
      if (ts.isOmittedExpression(el)) return;
      if (b?.kind === "host" && b.mech === "i18next" && i === 0) declareNames(el.name, scope, { kind: "translator", mech: "i18next", ns: b.ns });
      else declareNames(el.name, scope, null);
    });
  };

  const typeBinding = (t: TS.TypeNode | undefined, scope: Scope): Binding | null => {
    if (!t || !ts.isTypeReferenceNode(t) || !ts.isIdentifier(t.typeName)) return null;
    const b = scope.get(t.typeName.text);
    if (b?.kind === "ngxType") return { kind: "host", mech: "ngx-translate", ns: { ns: null, status: "DEFAULT" } };
    if (b?.kind === "tfunctionType") return { kind: "translator", mech: "i18next", ns: { ns: null, status: "UNRESOLVED" } };
    return null;
  };

  const declareParams = (fn: TS.SignatureDeclarationBase, scope: Scope): void => {
    for (const p of fn.parameters) {
      const tb = typeBinding(p.type, scope);
      declareNames(p.name, scope, tb);
      if (tb && ts.isConstructorDeclaration(fn) && ts.isIdentifier(p.name) && (ts.getModifiers(p)?.length ?? 0) > 0) classMembers[classMembers.length - 1]?.set(p.name.text, tb);
    }
  };

  const hoist = (statements: readonly TS.Statement[], scope: Scope): void => {
    for (const s of statements) {
      if (ts.isVariableStatement(s) && (s.declarationList.flags & ts.NodeFlags.Const) !== 0) {
        for (const d of s.declarationList.declarations) {
          if (!ts.isIdentifier(d.name) || !d.initializer) continue;
          const v = evalConst(d.initializer, scope);
          if (v) scope.set(d.name.text, { kind: "const", value: v });
        }
      } else if (ts.isEnumDeclaration(s)) {
        const props = new Map<string, ConstValue>();
        let complete = true;
        for (const m of s.members) {
          const name = propName(ts, m.name);
          const v = m.initializer ? evalConst(m.initializer, scope) : null;
          if (name !== null && v?.kind === "string") props.set(name, v);
          else complete = false;
        }
        scope.set(s.name.text, { kind: "const", value: { kind: "object", props, complete } });
      } else if (ts.isFunctionDeclaration(s) && s.name && !scope.hasOwn(s.name.text)) scope.set(s.name.text, { kind: "shadow" });
    }
  };

  const heuristic = (callee: TS.Expression, call: TS.CallExpression, scope: Scope): void => {
    const first = call.arguments[0] ? unwrap(ts, call.arguments[0]) : undefined;
    const key = first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first)) ? first.text : null;
    if (key === null) return;
    const u = unwrap(ts, callee);
    let source: string | null = null;
    let name: string | null = null;
    if (ts.isIdentifier(u)) {
      const b = scope.get(u.text);
      if (b?.kind === "import" && (HEURISTIC_NAME.test(b.name === "default" ? u.text : b.name) || LOC_MODULE.test(b.module))) {
        source = b.module;
        name = u.text;
      } else if ((!b || b.kind === "shadow" || b.kind === "keyExpr") && u.text === "t") {
        source = "(local or unbound identifier)";
        name = u.text;
      }
    } else if (ts.isPropertyAccessExpression(u) && HEURISTIC_NAME.test(u.name.text) && ts.isIdentifier(unwrap(ts, u.expression))) {
      const b = scope.get((unwrap(ts, u.expression) as TS.Identifier).text);
      if (b?.kind === "import" && LOC_MODULE.test(b.module)) {
        source = b.module;
        name = `${(unwrap(ts, u.expression) as TS.Identifier).text}.${u.name.text}`;
      }
    }
    if (source !== null && name !== null) a.heuristics.push({ path: a.path, line: lineOf(call), source, name, key });
  };

  const visitCall = (call: TS.CallExpression, scope: Scope): void => {
    const callee = unwrap(ts, call.expression);
    const args = call.arguments;
    if (ts.isIdentifier(callee)) {
      const b = scope.get(callee.text);
      if (b?.kind === "translator") return recordKeyArg(args[0], call, b.mech, b.ns, scope, args[1]);
      return heuristic(callee, call, scope);
    }
    if (ts.isPropertyAccessExpression(callee)) {
      const method = callee.name.text;
      const target = unwrap(ts, callee.expression);
      // i18next.use(...).init({...}) — static configuration (separators, default namespace)
      if (method === "init") {
        const root = chainRoot(target, scope);
        if (root?.kind === "host" && root.mech === "i18next") {
          const o = args[0] ? unwrap(ts, args[0]) : undefined;
          const cfg: I18nConfig = { path: a.path, line: lineOf(call) };
          if (o && ts.isObjectLiteralExpression(o)) {
            for (const p of o.properties) {
              if (!ts.isPropertyAssignment(p)) continue;
              const name = propName(ts, p.name);
              if (name !== "nsSeparator" && name !== "keySeparator" && name !== "defaultNS") continue;
              const init = unwrap(ts, p.initializer);
              const value = init.kind === ts.SyntaxKind.FalseKeyword && name !== "defaultNS" ? false : evalConst(init, scope);
              if (name === "defaultNS") cfg.defaultNS = value !== false && value?.kind === "string" ? value.value : null;
              else cfg[name] = value === false ? false : value?.kind === "string" ? value.value : null;
            }
          } else if (o) cfg.nsSeparator = null;
          a.configs.push(cfg);
          return;
        }
      }
      // Runtime message loading (e.g. messages fetched from a remote API): recorded as data, never executed.
      if (method === "setLocaleMessage" || method === "mergeLocaleMessage") {
        a.runtimeLoaders?.push({ path: a.path, line: lineOf(call), method });
        return;
      }
      // Options API / global injection: this.$t('key'), this.$te(...) (vue-i18n evidence required).
      if (target.kind === ts.SyntaxKind.ThisKeyword && VUE_GLOBAL_KEY_FUNCTIONS.has(method) && opts.vueI18n) return recordKeyArg(args[0], call, "vue-i18n", { ns: null, status: "DEFAULT" }, scope);
      const vh = vueHost(target, scope);
      if (vh?.kind === "host" && vh.mech === "vue-i18n" && VUE_KEY_FUNCTIONS.has(method)) return recordKeyArg(args[0], call, "vue-i18n", vh.ns, scope);
      let hostBinding: Binding | undefined;
      if (ts.isIdentifier(target)) hostBinding = scope.get(target.text);
      else if (ts.isPropertyAccessExpression(target) && target.expression.kind === ts.SyntaxKind.ThisKeyword) hostBinding = classMembers[classMembers.length - 1]?.get(target.name.text);
      else hostBinding = chainRoot(target, scope);
      if (hostBinding?.kind === "host" && hostBinding.mech === "i18next" && (method === "t" || method === "exists")) return recordKeyArg(args[0], call, "i18next", hostBinding.ns, scope, args[1]);
      if (hostBinding?.kind === "host" && hostBinding.mech === "ngx-translate" && ["instant", "get", "stream", "getStreamOnTranslationChange"].includes(method)) return recordKeyArg(args[0], call, "ngx-translate", hostBinding.ns, scope);
      if (hostBinding?.kind === "translator" && hostBinding.mech === "next-intl" && ["rich", "markup", "raw", "has"].includes(method)) return recordKeyArg(args[0], call, "next-intl", hostBinding.ns, scope);
      if (hostBinding?.kind === "import" && (packageOf(hostBinding.module) === null || isAliasSpecifier(hostBinding.module)) && method === "t") {
        a.hostCalls.push({ fromPath: a.path, line: lineOf(call), module: hostBinding.module, name: hostBinding.name, parts: args[0] ? keyParts(args[0], scope) : [] });
        return;
      }
      heuristic(callee, call, scope);
    }
  };

  const visitJsx = (node: TS.JsxSelfClosingElement | TS.JsxOpeningElement, scope: Scope): void => {
    if (!ts.isIdentifier(node.tagName)) return;
    const b = scope.get(node.tagName.text);
    if (b?.kind !== "trans") return;
    let keyExpr: TS.Expression | undefined;
    let ns: NsInfo = { ns: null, status: "DEFAULT" };
    for (const attr of node.attributes.properties) {
      if (!ts.isJsxAttribute(attr) || !ts.isIdentifier(attr.name)) continue;
      const init = attr.initializer;
      const expr = init === undefined ? undefined : ts.isStringLiteral(init) ? init : ts.isJsxExpression(init) ? init.expression : undefined;
      if (attr.name.text === "i18nKey") keyExpr = expr;
      else if (attr.name.text === "ns" && expr) ns = nsFromArg(expr, scope, "i18next");
      else if (attr.name.text === "t" && expr && ts.isIdentifier(unwrap(ts, expr))) {
        const tb = scope.get((unwrap(ts, expr) as TS.Identifier).text);
        if (tb?.kind === "translator" && ns.status === "DEFAULT") ns = tb.ns;
      }
    }
    if (keyExpr) {
      record(
        keyParts(keyExpr, scope).map((p) => (p.kind === "literal" && p.detection === "call-literal" ? { ...p, detection: "jsx-trans" as const } : p)),
        node,
        "i18next",
        ns,
      );
    }
  };

  const visit = (node: TS.Node, scope: Scope): void => {
    if (ts.isImportDeclaration(node)) return; // handled up front
    if (ts.isFunctionLike(node) && !ts.isTypeNode(node)) {
      const inner = new Scope(scope);
      declareParams(node, inner);
      const body = (node as TS.FunctionLikeDeclarationBase).body;
      if (body) {
        if (ts.isBlock(body)) {
          hoist(body.statements, inner);
          body.statements.forEach((s) => visit(s, inner));
        } else visit(body, inner);
      }
      return;
    }
    if (ts.isClassLike(node)) {
      const members = new Map<string, Binding>();
      classMembers.push(members);
      for (const m of node.members) {
        if (ts.isPropertyDeclaration(m) && ts.isIdentifier(m.name)) {
          const b = (m.initializer ? bindingFromInit(m.initializer, scope) : null) ?? typeBinding(m.type, scope);
          if (b && (b.kind === "host" || b.kind === "translator")) members.set(m.name.text, b);
        }
      }
      // Constructor first: parameter properties register class members used by other methods.
      const ctor = node.members.find((m) => ts.isConstructorDeclaration(m));
      if (ctor) declareParams(ctor, new Scope(scope));
      ts.forEachChild(node, (c) => visit(c, scope));
      classMembers.pop();
      return;
    }
    if (ts.isBlock(node) || ts.isModuleBlock(node) || ts.isCaseBlock(node)) {
      const inner = new Scope(scope);
      if (!ts.isCaseBlock(node)) hoist(node.statements, inner);
      ts.forEachChild(node, (c) => visit(c, inner));
      return;
    }
    if (ts.isVariableDeclarationList(node)) {
      // Parent pointers are not built (faster parsing), so const-ness is taken from the list here.
      const isConst = (node.flags & ts.NodeFlags.Const) !== 0;
      for (const d of node.declarations) {
        if (d.initializer) visit(d.initializer, scope);
        const binding = d.initializer ? bindingFromInit(d.initializer, scope) : null;
        if (!binding && isConst && d.initializer && ts.isIdentifier(d.name)) declareNames(d.name, scope, { kind: "keyExpr", init: d.initializer, scope });
        else declareNames(d.name, scope, binding && (binding.kind !== "const" || isConst) ? binding : null);
      }
      return;
    }
    if (ts.isCallExpression(node)) visitCall(node, scope);
    else if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) visitJsx(node, scope);
    else if (ts.isDecorator(node)) {
      const call = unwrap(ts, node.expression);
      if (ts.isCallExpression(call) && ts.isIdentifier(call.expression) && call.expression.text === "Component" && call.arguments[0] && ts.isObjectLiteralExpression(unwrap(ts, call.arguments[0]))) {
        for (const p of (unwrap(ts, call.arguments[0]) as TS.ObjectLiteralExpression).properties) {
          if (ts.isPropertyAssignment(p) && propName(ts, p.name) === "template") {
            const v = unwrap(ts, p.initializer);
            if (ts.isStringLiteral(v) || ts.isNoSubstitutionTemplateLiteral(v)) a.inlineTemplates.push({ text: v.text, line: lineOf(v) });
          }
        }
      }
    }
    ts.forEachChild(node, (c) => visit(c, scope));
  };

  const moduleScope = new Scope(null);
  try {
    for (const s of sf.statements) {
      if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) continue;
      const mod = s.moduleSpecifier.text;
      a.imports.push(mod);
      const clause = s.importClause;
      if (!clause || clause.isTypeOnly) {
        if (clause?.isTypeOnly && clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
          for (const el of clause.namedBindings.elements) {
            const imported = (el.propertyName ?? el.name).text;
            if (imported === "TFunction" && (mod === "i18next" || I18NEXT_HOOK_MODULES.has(mod))) moduleScope.set(el.name.text, { kind: "tfunctionType" });
            if (imported === "TranslateService" && mod === "@ngx-translate/core") moduleScope.set(el.name.text, { kind: "ngxType" });
          }
        }
        continue;
      }
      if (clause.name) moduleScope.set(clause.name.text, mod === "i18next" ? { kind: "host", mech: "i18next", ns: { ns: null, status: "DEFAULT" } } : { kind: "import", module: mod, name: "default" });
      const nb = clause.namedBindings;
      if (nb && ts.isNamespaceImport(nb)) moduleScope.set(nb.name.text, mod === "i18next" ? { kind: "host", mech: "i18next", ns: { ns: null, status: "DEFAULT" } } : { kind: "import", module: mod, name: "*" });
      if (nb && ts.isNamedImports(nb)) {
        for (const el of nb.elements) {
          const imported = (el.propertyName ?? el.name).text;
          const local = el.name.text;
          let b: Binding = { kind: "import", module: mod, name: imported };
          if (mod === "i18next" && imported === "t") b = { kind: "translator", mech: "i18next", ns: { ns: null, status: "DEFAULT" } };
          else if (mod === "i18next" && (imported === "default" || imported === "i18n")) b = { kind: "host", mech: "i18next", ns: { ns: null, status: "DEFAULT" } };
          else if (mod === "i18next" && imported === "TFunction") b = { kind: "tfunctionType" };
          else if (I18NEXT_HOOK_MODULES.has(mod) && imported === "useTranslation") b = { kind: "factory", mech: "i18next", name: "useTranslation" };
          else if (I18NEXT_HOOK_MODULES.has(mod) && imported === "Trans") b = { kind: "trans" };
          else if (I18NEXT_HOOK_MODULES.has(mod) && imported === "TFunction") b = { kind: "tfunctionType" };
          else if (I18NEXT_HOOK_MODULES.has(mod) && imported === "i18n") b = { kind: "host", mech: "i18next", ns: { ns: null, status: "DEFAULT" } };
          else if (mod === "next-intl" && imported === "useTranslations") b = { kind: "factory", mech: "next-intl", name: "useTranslations" };
          else if (mod === "next-intl/server" && imported === "getTranslations") b = { kind: "factory", mech: "next-intl", name: "getTranslations" };
          else if (mod === "@ngx-translate/core" && imported === "TranslateService") b = { kind: "ngxType" };
          else if ((mod === "vue-i18n" || ((mod === "#imports" || mod === "#i18n") && opts.nuxtAutoImports)) && imported === "useI18n") b = { kind: "factory", mech: "vue-i18n", name: "useI18n" };
          else if ((mod === "#app" || mod === "#imports") && imported === "useNuxtApp" && opts.nuxtAutoImports) b = { kind: "factory", mech: "vue-i18n", name: "useNuxtApp" };
          moduleScope.set(local, b);
        }
      }
    }
    for (const s of sf.statements) {
      if (ts.isExportDeclaration(s) && s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier)) a.imports.push(s.moduleSpecifier.text);
    }
    hoist(sf.statements, moduleScope);
    for (const s of sf.statements) visit(s, moduleScope);
    if (opts.collectSetupBindings) {
      const translators = new Map<string, KeyMechanism>();
      const consts = new Map<string, ConstValue>();
      const imports = new Map<string, { module: string; name: string }>();
      for (const [name, b] of moduleScope.own()) {
        if (b.kind === "translator") translators.set(name, b.mech);
        if (b.kind === "const") consts.set(name, b.value);
        if (b.kind === "import") imports.set(name, { module: b.module, name: b.name });
      }
      a.setupBindings = { translators, consts, imports };
    }
    // Exports usable by other files: string constants / constant objects and i18next instances.
    for (const s of sf.statements) {
      const exported = (ts.canHaveModifiers(s) ? (ts.getModifiers(s) ?? []) : []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      if (ts.isVariableStatement(s) && exported) {
        for (const d of s.declarationList.declarations) {
          if (!ts.isIdentifier(d.name)) continue;
          const b = moduleScope.get(d.name.text);
          if (b?.kind === "const") a.exports.set(d.name.text, b.value);
          if (b?.kind === "host" && b.mech === "i18next") a.instanceExports.add(d.name.text);
        }
      } else if (ts.isEnumDeclaration(s) && exported) {
        const b = moduleScope.get(s.name.text);
        if (b?.kind === "const") a.exports.set(s.name.text, b.value);
      } else if (ts.isExportAssignment(s)) {
        const x = unwrap(ts, s.expression);
        const b = ts.isIdentifier(x) ? moduleScope.get(x.text) : bindingFromInit(x, moduleScope);
        if (b?.kind === "host" && b.mech === "i18next") a.instanceExports.add("default");
        if (b?.kind === "const") a.exports.set("default", b.value);
      } else if (ts.isExportDeclaration(s) && !s.moduleSpecifier && s.exportClause && ts.isNamedExports(s.exportClause)) {
        for (const el of s.exportClause.elements) {
          const b = moduleScope.get((el.propertyName ?? el.name).text);
          if (b?.kind === "const") a.exports.set(el.name.text, b.value);
          if (b?.kind === "host" && b.mech === "i18next") a.instanceExports.add(el.name.text);
        }
      }
    }
    if (isResourceModulePath(a.path)) extractResourceModule(ts, sf, a, moduleScope, evalConst);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    a.analysisFailed = true; // e.g. pathological nesting depth
  }
  return a;
}

function extractResourceModule(ts: TSModule, sf: TS.SourceFile, a: FileAnalysis, scope: Scope, evalConst: (e: TS.Expression, s: Scope) => ConstValue | null): void {
  const { language, namespace } = resourcePathContext(a.path);
  const roots: TS.Expression[] = [];
  for (const s of sf.statements) {
    if (ts.isExportAssignment(s)) {
      roots.push(s.expression);
    } else if (ts.isVariableStatement(s) && (ts.getModifiers(s) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
      for (const d of s.declarationList.declarations) if (d.initializer) roots.push(d.initializer);
    } else if (ts.isExpressionStatement(s) && ts.isBinaryExpression(s.expression) && s.expression.left.getText(sf) === "module.exports") {
      roots.push(s.expression.right);
    }
  }
  const objects = roots.map((r) => unwrap(ts, r)).filter((r) => ts.isObjectLiteralExpression(r) || ts.isIdentifier(r));
  if (objects.length === 0) {
    a.resourceProblems.push("NO_STATIC_RESOURCE_EXPORT");
    return;
  }
  const walk = (o: TS.ObjectLiteralExpression, prefix: string[], depth: number): void => {
    if (depth > MAX_DEPTH) {
      a.resourceProblems.push("RESOURCE_TOO_DEEP");
      return;
    }
    for (const p of o.properties) {
      if (!ts.isPropertyAssignment(p) && !ts.isShorthandPropertyAssignment(p)) {
        a.resourceProblems.push("UNRESOLVED_RESOURCE_ENTRY");
        continue;
      }
      const name = propName(ts, p.name);
      if (name === null) {
        a.resourceProblems.push("UNRESOLVED_RESOURCE_ENTRY");
        continue;
      }
      const init: TS.Expression = ts.isPropertyAssignment(p) ? unwrap(ts, p.initializer) : p.name;
      const segs = [...prefix, name];
      if (ts.isObjectLiteralExpression(init)) walk(init, segs, depth + 1);
      else if (evalConst(init, scope) !== null || ts.isNumericLiteral(init) || ts.isArrayLiteralExpression(init) || init.kind === ts.SyntaxKind.TrueKeyword || init.kind === ts.SyntaxKind.FalseKeyword) {
        a.observations.push({ key: segs.join("."), kind: "definition", path: a.path, line: sf.getLineAndCharacterOfPosition(p.getStart(sf)).line + 1, detection: "resource-module", mechanism: null, namespace, namespaceStatus: namespace ? "PATH_CONVENTION" : "NOT_APPLICABLE", language, gitState: a.gitState, confidence: "CONFIRMED", nested: segs.length > 1 });
      } else a.resourceProblems.push("UNRESOLVED_RESOURCE_ENTRY");
    }
  };
  for (const o of objects) {
    if (ts.isObjectLiteralExpression(o)) walk(o, [], 0);
    else {
      const b = scope.get((o).text);
      if (!(b?.kind === "const" && b.value.kind === "object")) a.resourceProblems.push("UNRESOLVED_RESOURCE_ENTRY");
    }
  }
}

export interface ResourceStats {
  interpolation: { doubleBrace: number; singleBrace: number; printf: number; nestedT: number };
  pluralSuffixKeys: number;
  nonStringLeaves: number;
}

/** JSON resource: nested objects flattened with "." (the nesting is recorded so collisions can be detected). */
export function analyzeJsonResource(ts: TSModule, file: Pick<DiscoveredFile, "path" | "text" | "gitState">, stats: ResourceStats): FileAnalysis {
  const a: FileAnalysis = { path: file.path, gitState: file.gitState, imports: [], observations: [], dynamic: [], heuristics: [], exports: new Map(), instanceExports: new Set(), deferred: [], hostCalls: [], configs: [], inlineTemplates: [], parseError: false, analysisFailed: false, resourceProblems: [] };
  const sf = ts.parseJsonText(file.path, file.text);
  if (parseDiagnosticsOf(sf) > 0) a.resourceProblems.push("MALFORMED_RESOURCE");
  const root = sf.statements[0]?.expression;
  if (!root || !ts.isObjectLiteralExpression(root)) {
    a.resourceProblems.push("NOT_AN_OBJECT_RESOURCE");
    return a;
  }
  const { language, namespace } = resourcePathContext(file.path);
  const seen = new Set<string>();
  const walk = (o: TS.ObjectLiteralExpression, prefix: string[], depth: number): void => {
    if (depth > MAX_DEPTH) {
      a.resourceProblems.push("RESOURCE_TOO_DEEP");
      return;
    }
    for (const p of o.properties) {
      if (!ts.isPropertyAssignment(p)) continue;
      const name = propName(ts, p.name);
      if (name === null) continue;
      const segs = [...prefix, name];
      const v = p.initializer;
      if (ts.isObjectLiteralExpression(v)) {
        walk(v, segs, depth + 1);
        continue;
      }
      const key = segs.join(".");
      if (seen.has(key)) a.resourceProblems.push("DUPLICATE_RESOURCE_KEY");
      seen.add(key);
      if (ts.isStringLiteral(v)) {
        if (/\{\{\s*[^{}\s]+\s*\}\}/.test(v.text)) stats.interpolation.doubleBrace += 1;
        else if (/\{\s*[A-Za-z_][\w]*\s*(,[^{}]*)?\}/.test(v.text)) stats.interpolation.singleBrace += 1;
        if (/%(\d+\$)?[sdif]/.test(v.text)) stats.interpolation.printf += 1;
        if (/\$t\(/.test(v.text)) stats.interpolation.nestedT += 1;
      } else stats.nonStringLeaves += 1;
      if (/_(zero|one|two|few|many|other|plural)$/.test(name)) stats.pluralSuffixKeys += 1;
      a.observations.push({ key, kind: "definition", path: file.path, line: sf.getLineAndCharacterOfPosition(p.getStart(sf)).line + 1, detection: "resource-json", mechanism: null, namespace, namespaceStatus: namespace ? "PATH_CONVENTION" : "NOT_APPLICABLE", language, gitState: file.gitState, confidence: "CONFIRMED", nested: segs.length > 1 });
    }
  };
  walk(root, [], 0);
  return a;
}

/** Narrow, pattern-based recognition of `'key' | translate` in Angular templates (never claimed as complete). */
// ---------------------------------------------------------------- Vue single-file components

export interface VueIndexOptions {
  nuxtAutoImports: boolean;
  vueI18n: boolean;
}

type TemplatePart =
  | { kind: "literal"; value: string; detection: Detection }
  | { kind: "pattern"; prefix: string; suffix: string; infix?: string[]; reason: DynamicPattern["reason"] }
  | { kind: "deferred"; module: string; name: string; members: string[]; dynamicIndex: boolean };

/** Key parts of a template expression (Babel tree from the Vue parser, data only); constants come from `<script setup>`. */
function templateKeyParts(n: BabelNode, consts: ReadonlyMap<string, ConstValue>, imports: ReadonlyMap<string, { module: string; name: string }> = new Map(), depth = 0): TemplatePart[] {
  if (depth > MAX_DEPTH) return [{ kind: "pattern", prefix: "", suffix: "", reason: "UNSUPPORTED_EXPRESSION" }];
  const lit = literalString(n);
  if (lit !== null) return [{ kind: "literal", value: lit, detection: "template-call" }];
  const constOf = (x: BabelNode): ConstValue | null => {
    if (x.type === "Identifier" && typeof x.name === "string") return consts.get(x.name) ?? null;
    if (x.type === "MemberExpression") {
      const base = constOf(x.object as BabelNode);
      const prop = x.property as BabelNode;
      const key = x.computed ? literalString(prop) : prop.type === "Identifier" ? (prop.name as string) : null;
      return base?.kind === "object" && key !== null ? (base.props.get(key) ?? null) : null;
    }
    const l = literalString(x);
    return l === null ? null : { kind: "string", value: l };
  };
  if (n.type === "ConditionalExpression") return [...templateKeyParts(n.consequent as BabelNode, consts, imports, depth + 1), ...templateKeyParts(n.alternate as BabelNode, consts, imports, depth + 1)].map((p) => (p.kind === "literal" ? { ...p, detection: "conditional" as const } : p));
  if (n.type === "LogicalExpression" && (n.operator === "||" || n.operator === "??")) return [...templateKeyParts(n.left as BabelNode, consts, imports, depth + 1), ...templateKeyParts(n.right as BabelNode, consts, imports, depth + 1)];
  if (n.type === "TSAsExpression" || n.type === "TSNonNullExpression" || n.type === "ParenthesizedExpression") return templateKeyParts(n.expression as BabelNode, consts, imports, depth + 1);
  if (n.type === "Identifier" || n.type === "MemberExpression") {
    const v = constOf(n);
    if (v?.kind === "string") return [{ kind: "literal", value: v.value, detection: "constant" }];
    // Imported constant (relative or alias import in <script setup>): resolved across files in pass 2.
    const members: string[] = [];
    let dynamicIndex = false;
    let cur: BabelNode = n;
    while (cur.type === "MemberExpression") {
      const prop = cur.property as BabelNode;
      const key = cur.computed ? literalString(prop) : prop.type === "Identifier" ? (prop.name as string) : null;
      if (key === null) {
        dynamicIndex = true;
        members.length = 0;
      } else if (!dynamicIndex) members.unshift(key);
      cur = cur.object as BabelNode;
    }
    const imp = cur.type === "Identifier" ? imports.get(cur.name as string) : undefined;
    if (imp && (packageOf(imp.module) === null || isAliasSpecifier(imp.module))) return [{ kind: "deferred", module: imp.module, name: imp.name, members, dynamicIndex }];
    return [{ kind: "pattern", prefix: "", suffix: "", reason: "UNKNOWN_VARIABLE" }];
  }
  if (n.type === "TemplateLiteral" || (n.type === "BinaryExpression" && n.operator === "+")) {
    const pieces: Array<string | null> = [];
    const flatten = (x: BabelNode, d: number): void => {
      if (d > MAX_DEPTH) return void pieces.push(null);
      if (x.type === "BinaryExpression" && x.operator === "+") {
        flatten(x.left as BabelNode, d + 1);
        flatten(x.right as BabelNode, d + 1);
      } else if (x.type === "TemplateLiteral") {
        const quasis = (x.quasis as BabelNode[]) ?? [];
        const exprs = (x.expressions as BabelNode[]) ?? [];
        quasis.forEach((q, i) => {
          pieces.push((q.value as { cooked?: string | null } | undefined)?.cooked ?? null);
          const e = exprs[i];
          if (e) {
            const v = constOf(e);
            pieces.push(v?.kind === "string" ? v.value : null);
          }
        });
      } else {
        const v = constOf(x);
        pieces.push(v?.kind === "string" ? v.value : null);
      }
    };
    flatten(n, depth);
    if (!pieces.includes(null)) return [{ kind: "literal", value: pieces.join(""), detection: "template-call" }];
    return [{ kind: "pattern", ...patternOfPieces(pieces), reason: n.type === "TemplateLiteral" ? "TEMPLATE_LITERAL" : "CONCATENATION" }];
  }
  if (n.type === "CallExpression") return [{ kind: "pattern", prefix: "", suffix: "", reason: "FUNCTION_RESULT" }];
  return [{ kind: "pattern", prefix: "", suffix: "", reason: "UNSUPPORTED_EXPRESSION" }];
}

/**
 * One `.vue` file: every `<script>`/`<script setup>` block through the TypeScript-parser analysis (line numbers
 * preserved), then the template through the official Vue parser: `t()`/`$t()`/`$i18n.t()` calls in interpolations
 * and directive expressions, `<i18n-t keypath>` (static or provably static bound) and `v-t`. Template-scope
 * shadowing (`v-for` aliases, slot props) is respected; unbound `t()` stays heuristic.
 */
export function analyzeVueFile(ts: TSModule, file: Pick<DiscoveredFile, "path" | "text" | "gitState">, opts: VueIndexOptions): FileAnalysis {
  const a: FileAnalysis = { path: file.path, gitState: file.gitState, imports: [], observations: [], dynamic: [], heuristics: [], exports: new Map(), instanceExports: new Set(), deferred: [], hostCalls: [], configs: [], inlineTemplates: [], parseError: false, analysisFailed: false, resourceProblems: [], runtimeLoaders: [] };
  const sfc = parseSfc(file.text);
  if (!sfc.ok) {
    a.parseError = true;
    return a;
  }
  if (sfc.errors.length > 0) a.parseError = true;
  let setup: FileAnalysis["setupBindings"];
  for (const b of sfc.blocks) {
    if (b.type === "script") {
      if (b.src !== null) {
        a.resourceProblems.push("SFC_EXTERNAL_SCRIPT_SRC");
        continue;
      }
      const lang = b.lang ?? "js";
      if (!["js", "ts", "jsx", "tsx"].includes(lang)) {
        a.resourceProblems.push("SFC_SCRIPT_LANG_UNSUPPORTED");
        continue;
      }
      const text = "\n".repeat(Math.max(0, b.contentStartLine - 1)) + file.text.slice(b.contentStart, b.contentEnd);
      const sa = analyzeScript(ts, { path: file.path, text, gitState: file.gitState }, { kindPath: `block.${lang}`, nuxtAutoImports: opts.nuxtAutoImports, vueI18n: opts.vueI18n, collectSetupBindings: b.setup });
      a.imports.push(...sa.imports);
      a.observations.push(...sa.observations);
      a.dynamic.push(...sa.dynamic);
      a.heuristics.push(...sa.heuristics);
      a.deferred.push(...sa.deferred);
      a.hostCalls.push(...sa.hostCalls);
      a.configs.push(...sa.configs);
      a.runtimeLoaders?.push(...(sa.runtimeLoaders ?? []));
      a.parseError ||= sa.parseError;
      a.analysisFailed ||= sa.analysisFailed;
      if (b.setup) setup = sa.setupBindings;
    } else if (b.type === "custom" && b.tag === "i18n") a.resourceProblems.push("SFC_I18N_CUSTOM_BLOCK");
  }
  if (sfc.templateProblem) a.resourceProblems.push("SFC_TEMPLATE_UNSUPPORTED");
  if (!sfc.template) return a;
  const translators = setup?.translators ?? new Map<string, KeyMechanism>();
  const consts = setup?.consts ?? new Map<string, ConstValue>();
  const imports = setup?.imports ?? new Map<string, { module: string; name: string }>();
  const DEFAULT_NS: NsInfo = { ns: null, status: "DEFAULT" };
  const record = (parts: TemplatePart[], line: number, detection?: Detection): void => {
    for (const p of parts) {
      if (p.kind === "literal") a.observations.push({ key: p.value, kind: "usage", path: a.path, line, detection: detection && p.detection === "template-call" ? detection : p.detection, mechanism: "vue-i18n", namespace: null, namespaceStatus: "NOT_APPLICABLE", language: null, gitState: a.gitState, confidence: "CONFIRMED", nested: false });
      else if (p.kind === "deferred") a.deferred.push({ fromPath: a.path, line, part: p, mech: "vue-i18n", ns: DEFAULT_NS });
      else a.dynamic.push({ path: a.path, line, mechanism: "vue-i18n", namespace: DEFAULT_NS.ns, namespaceStatus: "NOT_APPLICABLE", prefix: p.prefix, suffix: p.suffix, ...(p.infix ? { infix: p.infix } : {}), reason: p.reason });
    }
  };
  const visitExpression = (exp: SimpleExpressionNode, shadowed: ReadonlySet<string>): void => {
    const ast = expressionAst(exp);
    if (ast === "ERROR") {
      a.parseError = true;
      return;
    }
    if (!ast) return;
    const complete = walkBabel(ast, (n) => {
      if (n.type !== "CallExpression") return;
      const callee = n.callee as BabelNode;
      let confirmed = false;
      let heuristicName: string | null = null;
      if (callee.type === "Identifier" && typeof callee.name === "string") {
        if (shadowed.has(callee.name)) return;
        if (VUE_GLOBAL_KEY_FUNCTIONS.has(callee.name)) {
          if (opts.vueI18n) confirmed = true;
          else heuristicName = callee.name;
        } else if (translators.get(callee.name) === "vue-i18n") confirmed = true;
        else if (callee.name === "t") heuristicName = "t";
      } else if (callee.type === "MemberExpression" && (callee.object as BabelNode).type === "Identifier" && (callee.object as BabelNode).name === "$i18n" && !shadowed.has("$i18n") && (callee.property as BabelNode).type === "Identifier" && VUE_KEY_FUNCTIONS.has((callee.property as BabelNode).name as string)) {
        if (opts.vueI18n) confirmed = true;
        else heuristicName = "$i18n.t";
      }
      const first = (n.arguments as BabelNode[] | undefined)?.[0];
      if (!first) return;
      const line = exp.loc.start.line + ((n.loc?.start.line ?? 1) - 1);
      if (confirmed) record(templateKeyParts(first, consts, imports), line);
      else if (heuristicName) {
        const key = literalString(first);
        if (key !== null) a.heuristics.push({ path: a.path, line, source: "(Vue template, unconfirmed binding)", name: heuristicName, key });
      }
    });
    if (!complete) a.analysisFailed = true;
  };
  let nodes = 0;
  const walk = (node: TemplateChildNode, shadowed: ReadonlySet<string>, depth: number): void => {
    nodes += 1;
    if (depth > 400 || nodes > 200_000) {
      a.analysisFailed = true;
      return;
    }
    if (node.type === NODE.INTERPOLATION) {
      if (node.content.type === NODE.SIMPLE_EXPRESSION) visitExpression(node.content, shadowed);
      return;
    }
    if (node.type !== NODE.ELEMENT) return;
    const e: ElementNode = node;
    const declared = declaredTemplateNames(e);
    const inner = declared.length ? new Set([...shadowed, ...declared]) : shadowed;
    const i18nT = I18N_T_COMPONENTS.has(e.tag);
    if (i18nT && opts.vueI18n) {
      const keypath = getStaticAttr(e, "keypath") ?? getStaticAttr(e, "path");
      if (keypath !== undefined) record([{ kind: "literal", value: keypath, detection: "component-keypath" }], e.loc.start.line);
    }
    for (const d of directives(e)) {
      const exp = d.exp && d.exp.type === NODE.SIMPLE_EXPRESSION ? d.exp : null;
      if (!exp) continue;
      const arg = d.arg && d.arg.type === NODE.SIMPLE_EXPRESSION && d.arg.isStatic ? d.arg.content : null;
      if (i18nT && opts.vueI18n && d.name === "bind" && (arg === "keypath" || arg === "path")) {
        const ast = expressionAst(exp);
        if (ast && ast !== "ERROR") record(templateKeyParts(ast, consts, imports), exp.loc.start.line, "component-keypath");
        continue;
      }
      if (d.name === "t" && opts.vueI18n) {
        const ast = expressionAst(exp);
        if (ast && ast !== "ERROR") {
          const pathProp = ast.type === "ObjectExpression" ? ((ast.properties as BabelNode[]) ?? []).find((p) => p.type === "ObjectProperty" && (((p.key as BabelNode).name ?? literalString(p.key as BabelNode)) === "path")) : undefined;
          record(templateKeyParts(pathProp ? (pathProp.value as BabelNode) : ast, consts, imports), exp.loc.start.line, "template-directive");
        }
        continue;
      }
      // v-for/v-slot declare names (handled above); their expressions are parsed by Vue as parameters, not calls.
      if (d.name === "for" || d.name === "slot") continue;
      visitExpression(exp, d.name === "on" ? inner : inner);
    }
    for (const c of e.children) walk(c, inner, depth + 1);
  };
  for (const c of sfc.template.children) walk(c, new Set(), 1);
  return a;
}

export function scanTranslatePipes(text: string, startLine: number): { literals: Array<{ key: string; line: number }>; dynamic: number[] } {
  const literals: Array<{ key: string; line: number }> = [];
  const dynamic: number[] = [];
  const lineAt = (idx: number): number => {
    let n = startLine;
    for (let i = 0; i < idx; i += 1) if (text.charCodeAt(i) === 10) n += 1;
    return n;
  };
  for (const m of text.matchAll(/\|\s*translate\b/g)) {
    let i = (m.index ?? 0) - 1;
    while (i >= 0 && /\s/.test(text[i] as string)) i -= 1;
    const q = text[i];
    if (q === "'" || q === '"') {
      const start = text.lastIndexOf(q, i - 1);
      const key = start >= 0 ? text.slice(start + 1, i) : "";
      if (start >= 0 && i - start <= 300 && !key.includes("\n") && key.length > 0) {
        literals.push({ key, line: lineAt(start) });
        continue;
      }
    }
    dynamic.push(lineAt(m.index ?? 0));
  }
  return { literals, dynamic };
}

// ---------------------------------------------------------------- index assembly

export interface KeyEntry {
  key: string;
  definitions: number;
  usages: number;
  constants: number;
  namespaces: string[];
  languages: string[];
  mechanisms: string[];
  gitStates: string[];
  nestedResource: boolean;
  locations: Array<Pick<Observation, "path" | "line" | "kind" | "detection" | "namespace" | "namespaceStatus" | "language" | "gitState" | "confidence">>;
}

export type CoverageReason =
  | "PARSE_ERRORS"
  | "ANALYSIS_FAILED"
  | "MALFORMED_RESOURCES"
  | "UNRESOLVED_RESOURCE_ENTRIES"
  | "UNSUPPORTED_RESOURCE_FORMATS"
  | "EXCLUDED_RELEVANT_FILES"
  | "UNANALYZED_SOURCE_FORMATS"
  | "TEMPLATE_PATTERN_RECOGNITION"
  | "UNSUPPORTED_LOCALIZATION_MECHANISMS"
  | "HEURISTIC_LOCALIZATION_CALLS"
  | "AMBIGUOUS_NAMESPACE_CONFIGURATION"
  | "UNRESOLVED_NAMESPACES"
  | "DYNAMIC_PATTERN_LIMIT"
  | "NO_LOCALIZATION_MECHANISM_RECOGNIZED"
  | "KEY_LIMIT_EXCEEDED"
  | "UNSUPPORTED_SFC_CONTENT"
  | "SFC_I18N_CUSTOM_BLOCKS"
  | "UNRESOLVED_ALIAS_IMPORTS";

export type CoverageStatus = "COMPLETE_FOR_SUPPORTED_PATTERNS" | "PARTIAL" | "UNSUPPORTED" | "FAILED";

export interface KeyIndex {
  entries: Map<string, KeyEntry>;
  /** effective namespace-qualified form → raw keys */
  effective: Map<string, string[]>;
  /** case-folded + NFC form → raw keys */
  folded: Map<string, string[]>;
  /** nested-resource path prefixes ("a", "a.b" for leaf "a.b.c") → leaf keys */
  nestedPrefixes: Map<string, string[]>;
  dynamic: DynamicPattern[];
  dynamicOverflow: boolean;
  heuristics: Map<string, HeuristicCall[]>;
  heuristicGroups: Array<{ source: string; name: string; calls: number; sampleKeys: string[] }>;
  separators: { i18nextNs: Array<string | false>; i18nextKey: Array<string | false>; provenance: "CONFIGURED" | "LIBRARY_DEFAULT" | "AMBIGUOUS" | "NOT_APPLICABLE"; nextIntlNs: boolean };
  configs: I18nConfig[];
  mechanismsUsed: KeyMechanism[];
  helperBindings: Array<{ mechanism: KeyMechanism; usages: number; namespaces: string[] }>;
  stats: ResourceStats;
  coverage: {
    status: CoverageStatus;
    inventoryEnumeration: "COMPLETE";
    supportedFileProcessing: "COMPLETE" | "INCOMPLETE";
    patternRecognition: "COMPLETE" | "INCOMPLETE";
    uniqueness: "NOT_ESTABLISHED";
    reasons: Array<{ code: CoverageReason; count: number; examples: string[] }>;
    /**
     * Where message DEFINITIONS can live. Repository-local resources are indexed; messages loaded at runtime
     * (e.g. `setLocaleMessage` with data from a remote API) are detected as code but never fetched or executed,
     * so a local NOT_FOUND never establishes availability (remote state is NOT_CHECKED).
     */
    messageSources: { repositoryLocal: "INDEXED" | "NONE_FOUND"; runtimeLoading: "NOT_DETECTED" | "DETECTED_NOT_INDEXED"; remoteApiChecked: false; remote: "NOT_CHECKED" };
    counts: {
      resourceFiles: number;
      scriptFiles: number;
      templateFiles: number;
      vueFiles: number;
      parsedFiles: number;
      observations: number;
      keys: number;
      definitions: number;
      usages: number;
      constants: number;
      usagesWithoutDefinition: number;
      dynamicBounded: number;
      dynamicUnbounded: number;
      heuristicCalls: number;
      runtimeMessageLoaders: number;
    };
  };
  runtimeLoaders: RuntimeLoader[];
}

export interface IndexInputs {
  files: readonly DiscoveredFile[];
  excludedRelevant: ReadonlyArray<{ path: string; reason: string }>;
  /** Called once with every script's import specifiers; returns detected-but-unsupported mechanisms. */
  unsupportedMechanisms: (fileImports: Array<{ path: string; imports: string[] }>) => string[];
  limits: { maxIndexedKeys: number; maxLocationsPerKey: number; maxDynamicPatterns: number };
  /** Per-file vue-i18n / Nuxt evidence (scripts and .vue files). Absent ⇒ no auto-imports, no global $t. */
  vueOptions?: (path: string) => VueIndexOptions;
  /** Alias resolution (Nuxt `~/`, `@/`, `~~/`, `@@/`, `#shared`) to a repository-relative base path. */
  resolveAlias?: (fromPath: string, spec: string) => { status: "RESOLVED"; base: string } | { status: "UNRESOLVED"; reason: string } | { status: "NOT_ALIAS" };
}

function resolveModule(fromPath: string, spec: string, known: ReadonlyMap<string, unknown>, alias?: IndexInputs["resolveAlias"]): string | null {
  let base: string;
  if (spec.startsWith(".")) base = posix.normalize(posix.join(posix.dirname(fromPath), spec));
  else {
    const r = alias?.(fromPath, spec);
    if (r?.status !== "RESOLVED") return null;
    base = r.base;
  }
  if (base.startsWith("..") || base === "") return null;
  const stripped = base.replace(/\.(m|c)?js$/, "");
  const exts = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"];
  const candidates = [base, ...exts.map((e) => stripped + e), ...exts.map((e) => `${base}/index${e}`)];
  return candidates.find((c) => known.has(c)) ?? null;
}

export function buildKeyIndex(ts: TSModule, input: IndexInputs): KeyIndex {
  const stats: ResourceStats = { interpolation: { doubleBrace: 0, singleBrace: 0, printf: 0, nestedT: 0 }, pluralSuffixKeys: 0, nonStringLeaves: 0 };
  const analyses = new Map<string, FileAnalysis>();
  const reasons = new Map<CoverageReason, string[]>();
  const addReason = (code: CoverageReason, example: string): void => {
    const list = reasons.get(code) ?? [];
    list.push(example);
    reasons.set(code, list);
  };
  const scripts = input.files.filter((f) => f.category === "script-source");
  const resources = input.files.filter((f) => f.category === "resource");
  const templates = input.files.filter((f) => f.category === "template-source");
  for (const f of resources) analyses.set(f.path, analyzeJsonResource(ts, f, stats));
  const vueOpts = (path: string): VueIndexOptions => input.vueOptions?.(path) ?? { nuxtAutoImports: false, vueI18n: false };
  for (const f of scripts) analyses.set(f.path, analyzeScript(ts, f, vueOpts(f.path)));
  const vueTemplates = templates.filter((t) => /\.vue$/i.test(t.path));
  for (const f of vueTemplates) analyses.set(f.path, analyzeVueFile(ts, f, vueOpts(f.path)));

  // Pass 2: cross-file constants and i18next instances (relative imports only; aliases stay unresolved).
  for (const a of analyses.values()) {
    for (const d of a.deferred) {
      const target = resolveModule(a.path, d.part.module, analyses, input.resolveAlias);
      let value: ConstValue | undefined = target ? analyses.get(target)?.exports.get(d.part.name) : undefined;
      for (const m of d.part.members) value = value?.kind === "object" ? value.props.get(m) : undefined;
      const push = (key: string, detection: Detection, kind: ObservationKind = "usage"): void => {
        a.observations.push({ key, kind, path: a.path, line: d.line, detection, mechanism: d.mech, namespace: d.ns.ns, namespaceStatus: d.ns.status, language: null, gitState: a.gitState, confidence: "CONFIRMED", nested: false });
      };
      if (value?.kind === "string" && !d.part.dynamicIndex) push(value.value, "imported-constant");
      else if (value?.kind === "object" && d.part.dynamicIndex && value.complete && [...value.props.values()].every((v) => v.kind === "string")) {
        for (const v of value.props.values()) push((v as { value: string }).value, "finite-enumeration");
      } else {
        a.dynamic.push({ path: a.path, line: d.line, mechanism: d.mech, namespace: d.ns.ns, namespaceStatus: d.ns.status, prefix: "", suffix: "", reason: "UNRESOLVED_IMPORTED_CONSTANT" });
        if (!target && isAliasSpecifier(d.part.module)) addReason("UNRESOLVED_ALIAS_IMPORTS", `${a.path}:${d.line} (${d.part.module.slice(0, 80)})`);
        continue;
      }
      // The whole imported container is a localization-constant source.
      const root: ConstValue | undefined = target ? analyses.get(target)?.exports.get(d.part.name) : undefined;
      if (root?.kind === "object") {
        const leaves: string[] = [];
        const collect = (v: ConstValue, depth: number): void => {
          if (depth > MAX_DEPTH) return;
          if (v.kind === "string") leaves.push(v.value);
          else for (const c of v.props.values()) collect(c, depth + 1);
        };
        collect(root, 0);
        for (const l of leaves) push(l, "key-constant-container", "constant");
      }
    }
    for (const h of a.hostCalls) {
      const target = resolveModule(a.path, h.module, analyses, input.resolveAlias);
      if (!target && isAliasSpecifier(h.module)) addReason("UNRESOLVED_ALIAS_IMPORTS", `${a.path}:${h.line} (${h.module.slice(0, 80)})`);
      if (target && analyses.get(target)?.instanceExports.has(h.name)) {
        for (const p of h.parts) {
          if (p.kind === "literal") a.observations.push({ key: p.value, kind: "usage", path: a.path, line: h.line, detection: p.detection, mechanism: "i18next", namespace: null, namespaceStatus: "DEFAULT", language: null, gitState: a.gitState, confidence: "CONFIRMED", nested: false });
          else a.dynamic.push({ path: a.path, line: h.line, mechanism: "i18next", namespace: null, namespaceStatus: "DEFAULT", prefix: p.kind === "pattern" ? p.prefix : "", suffix: p.kind === "pattern" ? p.suffix : "", ...(p.kind === "pattern" && p.infix ? { infix: p.infix } : {}), reason: p.kind === "pattern" ? p.reason : "UNRESOLVED_IMPORTED_CONSTANT" });
        }
      } else {
        const lit = h.parts.find((p): p is Extract<KeyPart, { kind: "literal" }> => p.kind === "literal");
        a.heuristics.push({ path: a.path, line: h.line, source: h.module, name: `${h.name === "default" ? "(default)" : h.name}.t`, key: lit?.value ?? null });
      }
    }
  }

  const all = [...analyses.values()];
  const mechanismsUsed = new Set<KeyMechanism>();
  for (const a of all) for (const o of a.observations) if (o.mechanism) mechanismsUsed.add(o.mechanism);
  for (const a of all) for (const d of a.dynamic) mechanismsUsed.add(d.mechanism);
  const ngxPresent = mechanismsUsed.has("ngx-translate") || scripts.some((f) => /@ngx-translate\/core/.test(f.text));

  // Angular templates (pattern recognition only).
  const templateAnalyses: FileAnalysis[] = [];
  const scanInto = (path: string, gitState: GitFileState, text: string, startLine: number, target: FileAnalysis): void => {
    const r = scanTranslatePipes(text, startLine);
    for (const l of r.literals) target.observations.push({ key: l.key, kind: "usage", path, line: l.line, detection: "template-pipe", mechanism: "ngx-translate", namespace: null, namespaceStatus: "NOT_APPLICABLE", language: null, gitState, confidence: "PATTERN", nested: false });
    for (const line of r.dynamic) target.dynamic.push({ path, line, mechanism: "ngx-translate", namespace: null, namespaceStatus: "NOT_APPLICABLE", prefix: "", suffix: "", reason: "NON_LITERAL_TEMPLATE_PIPE" });
    if (r.literals.length + r.dynamic.length > 0) mechanismsUsed.add("ngx-translate");
  };
  for (const t of templates) {
    if (/\.vue$/i.test(t.path)) continue; // analysed above (vue-sfc)
    if (/\.html?$/i.test(t.path) && ngxPresent) {
      const ta: FileAnalysis = { path: t.path, gitState: t.gitState, imports: [], observations: [], dynamic: [], heuristics: [], exports: new Map(), instanceExports: new Set(), deferred: [], hostCalls: [], configs: [], inlineTemplates: [], parseError: false, analysisFailed: false, resourceProblems: [] };
      scanInto(t.path, t.gitState, t.text, 1, ta);
      templateAnalyses.push(ta);
      addReason("TEMPLATE_PATTERN_RECOGNITION", t.path);
    } else addReason("UNANALYZED_SOURCE_FORMATS", t.path);
  }
  if (ngxPresent) for (const a of all) for (const it of a.inlineTemplates) {
    scanInto(a.path, a.gitState, it.text, it.line, a);
    addReason("TEMPLATE_PATTERN_RECOGNITION", a.path);
  }
  all.push(...templateAnalyses);

  // i18next separators: configured literals, else documented library defaults (":" / ".").
  const configs = all.flatMap((a) => a.configs);
  const nsSet = new Set<string | false>();
  const keySet = new Set<string | false>();
  let unresolvedCfg = false;
  for (const c of configs) {
    if (c.nsSeparator === null || c.keySeparator === null) unresolvedCfg = true;
    else {
      if (c.nsSeparator !== undefined) nsSet.add(c.nsSeparator);
      if (c.keySeparator !== undefined) keySet.add(c.keySeparator);
    }
  }
  const i18nextUsed = mechanismsUsed.has("i18next");
  let provenance: KeyIndex["separators"]["provenance"] = i18nextUsed ? "LIBRARY_DEFAULT" : "NOT_APPLICABLE";
  if (configs.length > 0 && (nsSet.size > 0 || keySet.size > 0)) provenance = "CONFIGURED";
  if (nsSet.size === 0) nsSet.add(":");
  if (keySet.size === 0) keySet.add(".");
  if (unresolvedCfg || nsSet.size > 1 || keySet.size > 1) {
    provenance = "AMBIGUOUS";
    nsSet.add(":");
    addReason("AMBIGUOUS_NAMESPACE_CONFIGURATION", configs.map((c) => `${c.path}:${c.line}`).join(", ") || "unresolved init options");
  }
  const separators = { i18nextNs: [...nsSet], i18nextKey: [...keySet], provenance, nextIntlNs: mechanismsUsed.has("next-intl") };

  // Assemble entries.
  const entries = new Map<string, KeyEntry>();
  const effective = new Map<string, Set<string>>();
  const folded = new Map<string, Set<string>>();
  const nestedPrefixes = new Map<string, Set<string>>();
  let overflow = false;
  let observations = 0;
  let definitions = 0;
  let usages = 0;
  let constants = 0;
  const addTo = (m: Map<string, Set<string>>, k: string, v: string): void => {
    const s = m.get(k) ?? new Set<string>();
    s.add(v);
    m.set(k, s);
  };
  const nsSeps = separators.i18nextNs.filter((s): s is string => typeof s === "string");
  for (const a of all) {
    for (const o of a.observations) {
      observations += 1;
      let e = entries.get(o.key);
      if (!e) {
        if (entries.size >= input.limits.maxIndexedKeys) {
          overflow = true;
          continue;
        }
        e = { key: o.key, definitions: 0, usages: 0, constants: 0, namespaces: [], languages: [], mechanisms: [], gitStates: [], nestedResource: false, locations: [] };
        entries.set(o.key, e);
        addTo(folded, o.key.normalize("NFC").toLowerCase(), o.key);
      }
      if (o.kind === "definition") {
        e.definitions += 1;
        definitions += 1;
      } else if (o.kind === "usage") {
        e.usages += 1;
        usages += 1;
      } else {
        e.constants += 1;
        constants += 1;
      }
      if (o.namespace !== null && !e.namespaces.includes(o.namespace)) e.namespaces.push(o.namespace);
      if (o.language !== null && !e.languages.includes(o.language)) e.languages.push(o.language);
      if (o.mechanism !== null && !e.mechanisms.includes(o.mechanism)) e.mechanisms.push(o.mechanism);
      if (!e.gitStates.includes(o.gitState)) e.gitStates.push(o.gitState);
      if (o.nested) {
        e.nestedResource = true;
        const segs = o.key.split(".");
        for (let i = 1; i < segs.length; i += 1) addTo(nestedPrefixes, segs.slice(0, i).join("."), o.key);
      }
      if (e.locations.length < input.limits.maxLocationsPerKey) {
        e.locations.push({ path: o.path, line: o.line, kind: o.kind, detection: o.detection, namespace: o.namespace, namespaceStatus: o.namespaceStatus, language: o.language, gitState: o.gitState, confidence: o.confidence });
      }
      // Effective namespace-qualified forms.
      if (o.namespace !== null) {
        if (o.mechanism === "i18next" || (o.mechanism === null && i18nextUsed)) for (const s of nsSeps) addTo(effective, `${o.namespace}${s}${o.key}`, o.key);
        if (o.mechanism === "next-intl" || (o.mechanism === null && separators.nextIntlNs)) addTo(effective, `${o.namespace}.${o.key}`, o.key);
      }
      if (o.mechanism === "i18next") for (const s of nsSeps) if (o.key.includes(s)) addTo(effective, o.key, o.key);
      if (o.namespaceStatus === "UNRESOLVED") addReason("UNRESOLVED_NAMESPACES", `${o.path}:${o.line}`);
    }
  }
  for (const e of entries.values()) {
    for (const k of ["namespaces", "languages", "mechanisms", "gitStates"] as const) e[k].sort();
  }

  let dynamic = all.flatMap((a) => a.dynamic);
  for (const d of dynamic) if (d.namespaceStatus === "UNRESOLVED") addReason("UNRESOLVED_NAMESPACES", `${d.path}:${d.line}`);
  let dynamicOverflow = false;
  if (dynamic.length > input.limits.maxDynamicPatterns) {
    dynamicOverflow = true;
    dynamic = dynamic.slice(0, input.limits.maxDynamicPatterns);
    addReason("DYNAMIC_PATTERN_LIMIT", `${dynamic.length}+ patterns`);
  }
  const heuristicCalls = all.flatMap((a) => a.heuristics);
  const heuristics = new Map<string, HeuristicCall[]>();
  const groups = new Map<string, { source: string; name: string; calls: number; sampleKeys: string[] }>();
  for (const h of heuristicCalls) {
    if (h.key !== null) heuristics.set(h.key, [...(heuristics.get(h.key) ?? []), h].slice(0, input.limits.maxLocationsPerKey));
    const g = groups.get(`${h.source}\0${h.name}`) ?? { source: h.source, name: h.name, calls: 0, sampleKeys: [] };
    g.calls += 1;
    if (h.key !== null && g.sampleKeys.length < 5 && !g.sampleKeys.includes(h.key)) g.sampleKeys.push(h.key);
    groups.set(`${h.source}\0${h.name}`, g);
    addReason("HEURISTIC_LOCALIZATION_CALLS", `${h.path}:${h.line}`);
  }

  for (const a of all) {
    if (a.parseError) addReason("PARSE_ERRORS", a.path);
    if (a.analysisFailed) addReason("ANALYSIS_FAILED", a.path);
    for (const p of new Set(a.resourceProblems)) {
      if (p === "MALFORMED_RESOURCE" || p === "NOT_AN_OBJECT_RESOURCE" || p === "RESOURCE_TOO_DEEP") addReason("MALFORMED_RESOURCES", a.path);
      else if (p === "UNRESOLVED_RESOURCE_ENTRY" || p === "NO_STATIC_RESOURCE_EXPORT") addReason("UNRESOLVED_RESOURCE_ENTRIES", a.path);
      else if (p === "SFC_I18N_CUSTOM_BLOCK") addReason("SFC_I18N_CUSTOM_BLOCKS", a.path);
      else if (p.startsWith("SFC_")) addReason("UNSUPPORTED_SFC_CONTENT", `${a.path} (${p})`);
    }
  }
  for (const f of input.files) if (f.category === "unsupported-resource") addReason("UNSUPPORTED_RESOURCE_FORMATS", f.path);
  for (const x of input.excludedRelevant) addReason("EXCLUDED_RELEVANT_FILES", `${x.path} (${x.reason})`);
  for (const m of input.unsupportedMechanisms(scripts.map((f) => ({ path: f.path, imports: analyses.get(f.path)?.imports ?? [] })))) addReason("UNSUPPORTED_LOCALIZATION_MECHANISMS", m);
  const confirmedSomething = definitions + usages + constants > 0 || dynamic.length > 0;
  if (!confirmedSomething) addReason("NO_LOCALIZATION_MECHANISM_RECOGNIZED", "no resource definitions or recognized localization calls");
  if (overflow) addReason("KEY_LIMIT_EXCEEDED", `more than ${input.limits.maxIndexedKeys} keys`);

  // Runtime/remote message loading is a REMOTE dimension (messageSources), not a gap in repository-local coverage (ADR-061).
  const runtimeLoaders = all.flatMap((a) => a.runtimeLoaders ?? []);
  const processingReasons: CoverageReason[] = ["PARSE_ERRORS", "ANALYSIS_FAILED", "MALFORMED_RESOURCES", "UNRESOLVED_RESOURCE_ENTRIES", "UNSUPPORTED_RESOURCE_FORMATS", "EXCLUDED_RELEVANT_FILES", "UNANALYZED_SOURCE_FORMATS", "UNSUPPORTED_SFC_CONTENT", "SFC_I18N_CUSTOM_BLOCKS"];
  const status: CoverageStatus = overflow ? "FAILED" : !confirmedSomething ? "UNSUPPORTED" : reasons.size > 0 ? "PARTIAL" : "COMPLETE_FOR_SUPPORTED_PATTERNS";
  const helper = new Map<KeyMechanism, { usages: number; namespaces: Set<string> }>();
  for (const a of all) for (const o of a.observations) {
    if (!o.mechanism || o.kind !== "usage") continue;
    const h = helper.get(o.mechanism) ?? { usages: 0, namespaces: new Set<string>() };
    h.usages += 1;
    if (o.namespace) h.namespaces.add(o.namespace);
    helper.set(o.mechanism, h);
  }
  const defined = new Set([...entries.values()].filter((e) => e.definitions > 0).map((e) => e.key));
  const usedOnly = [...entries.values()].filter((e) => e.usages > 0 && !defined.has(e.key)).length;
  const toArr = (m: Map<string, Set<string>>): Map<string, string[]> => new Map([...m.entries()].map(([k, v]) => [k, [...v].sort()]));
  return {
    entries,
    effective: toArr(effective),
    folded: toArr(folded),
    nestedPrefixes: toArr(nestedPrefixes),
    dynamic,
    dynamicOverflow,
    heuristics,
    heuristicGroups: [...groups.values()].sort((x, y) => y.calls - x.calls),
    separators,
    configs,
    mechanismsUsed: [...mechanismsUsed].sort(),
    helperBindings: [...helper.entries()].map(([mechanism, h]) => ({ mechanism, usages: h.usages, namespaces: [...h.namespaces].sort().slice(0, 50) })),
    stats,
    coverage: {
      status,
      inventoryEnumeration: "COMPLETE",
      supportedFileProcessing: processingReasons.some((r) => reasons.has(r)) || overflow ? "INCOMPLETE" : "COMPLETE",
      patternRecognition: (["TEMPLATE_PATTERN_RECOGNITION", "UNSUPPORTED_LOCALIZATION_MECHANISMS", "HEURISTIC_LOCALIZATION_CALLS", "AMBIGUOUS_NAMESPACE_CONFIGURATION", "UNRESOLVED_NAMESPACES", "DYNAMIC_PATTERN_LIMIT", "NO_LOCALIZATION_MECHANISM_RECOGNIZED", "UNRESOLVED_ALIAS_IMPORTS"] as const).some((r) => reasons.has(r)) ? "INCOMPLETE" : "COMPLETE",
      uniqueness: "NOT_ESTABLISHED",
      reasons: [...reasons.entries()].map(([code, ex]) => ({ code, count: ex.length, examples: [...new Set(ex)].slice(0, 5) })).sort((x, y) => (x.code < y.code ? -1 : 1)),
      counts: {
        resourceFiles: resources.length,
        scriptFiles: scripts.length,
        templateFiles: templates.length,
        vueFiles: vueTemplates.length,
        parsedFiles: resources.length + scripts.length + vueTemplates.length + templateAnalyses.length,
        observations,
        keys: entries.size,
        definitions,
        usages,
        constants,
        usagesWithoutDefinition: usedOnly,
        dynamicBounded: dynamic.filter((d) => !isUnboundedPattern(d)).length,
        dynamicUnbounded: dynamic.filter((d) => isUnboundedPattern(d)).length,
        heuristicCalls: heuristicCalls.length,
        runtimeMessageLoaders: runtimeLoaders.length,
      },
      messageSources: { repositoryLocal: definitions > 0 ? "INDEXED" : "NONE_FOUND", runtimeLoading: runtimeLoaders.length > 0 ? "DETECTED_NOT_INDEXED" : "NOT_DETECTED", remoteApiChecked: false, remote: "NOT_CHECKED" },
    },
    runtimeLoaders: runtimeLoaders.slice(0, 100),
  };
}
