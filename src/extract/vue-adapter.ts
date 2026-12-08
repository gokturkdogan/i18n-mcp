import type * as TS from "typescript";
import type { DirectiveNode, ElementNode, SimpleExpressionNode, TemplateChildNode, TextNode } from "@vue/compiler-dom";
import { CODE_ELEMENTS, collapse, decodeFragmentText, GENERAL_ATTRS, INLINE, PREFORMATTED, SKIP_CONTENT, TECHNICAL_ATTRS, userFacingAttribute, type AdapterContext, type AdapterResult, type Occurrence, type OccurrenceStatus, type VueFileReport } from "./html-adapter.js";
import { classifyLanguage, looksLikeIdentifier, technicalTokenReason, type LanguageClass } from "./language.js";
import {
  composerBindingsInScript,
  declaredTemplateNames,
  directives,
  expressionAst,
  getStaticAttr,
  I18N_T_COMPONENTS,
  literalString,
  NODE,
  NS,
  parseSfc,
  TAG_TYPE,
  VUE_I18N_GLOBAL_FUNCTIONS,
  VUE_I18N_KEY_FUNCTIONS,
  walkBabel,
  type BabelNode,
} from "../vue/sfc.js";

/**
 * Vue 3 Single-File Component extraction adapter `vue-sfc@1` (EXTRACTION_POLICY §3a, ADR-055).
 *
 * Candidate contexts (template only): static text, static user-facing
 * attributes (the HTML allowlist), and provably static bound attribute values
 * (`:placeholder="'Ürün Ara'"`, `v-bind:title="`Kapat`"` — one string literal,
 * no escapes, no entities, no substitutions). Existing localized expressions
 * (`t()`, `$t()`, `<i18n-t>`, `v-t`) are never candidates. Script blocks are
 * never extraction sources: visible-looking string literals there are reported
 * as UNSUPPORTED so changes touching them make coverage PARTIAL.
 */

export const VUE_SFC_ADAPTER = Object.freeze({
  id: "vue-sfc",
  version: 1,
  formats: [".vue"],
  contexts: [
    "template static text",
    "static user-facing attributes (HTML allowlist; title/aria-* also on components)",
    "provably static bound attribute values (:attr / v-bind:attr with exactly one string or substitution-free template literal)",
  ],
  coordinates: "zero-based half-open UTF-16 code-unit offsets into the decoded full .vue file (UTF-8 BOM excluded); line/column 1-based, column in UTF-16 units; byte offsets reported separately",
  unsupported: [
    "template languages other than HTML (pug…), external template src, multiple template blocks",
    "text split by interpolations, elements or components (sentence fragments)",
    "string literals inside expressions (ternaries, concatenation, function arguments, event handlers)",
    "bound literals with escapes or HTML entities",
    "<i18n-t> slot content, v-pre content, content replaced by v-html/v-text",
    "SVG and MathML text",
    "<script> string literals (never extracted; reported when touched by a change)",
    "custom template delimiters configured outside the file",
  ],
});

const VUE_MECHANISMS = ["vue-i18n", "nuxt-i18n"];

/** Visible-looking literal text (review signal only; never a candidate source). */
export function looksLinguistic(value: string): boolean {
  const s = value.trim();
  if (!/\p{L}/u.test(s) || technicalTokenReason(s) || looksLikeIdentifier(s)) return false;
  const tokens = s.split(/\s+/);
  if (tokens.every((t) => /^[a-z0-9:_\-[\]/.#%!()=,&>~*+@]+$/.test(t)) && tokens.some((t) => /[-:_[\]/]/.test(t))) return false; // class lists, routes, selectors
  if (/[çğıöşüÇĞİÖŞÜ]/.test(s)) return true;
  if (tokens.filter((t) => /\p{L}{2,}/u.test(t)).length >= 2) return true;
  return classifyLanguage(s) === "LIKELY_TURKISH" || /^\p{Lu}\p{Ll}+[.!?…:]?$/u.test(s);
}

function scriptKind(ts: typeof TS, lang: string | null): TS.ScriptKind {
  if (lang === "ts") return ts.ScriptKind.TS;
  if (lang === "tsx") return ts.ScriptKind.TSX;
  if (lang === "jsx") return ts.ScriptKind.JSX;
  return ts.ScriptKind.JS;
}

const KEY_CALLEES = new Set([...VUE_I18N_GLOBAL_FUNCTIONS, ...VUE_I18N_KEY_FUNCTIONS, "useI18n", "defineI18nRoute", "useLocalePath", "localePath", "useRouteBaseName", "useLocalizedPath", "navigateTo", "useFetch", "$fetch", "fetch", "require", "import"]);

/** String literals of a script block that look like visible text (full-file offsets of the literal content). */
export function scanScriptLiterals(ts: typeof TS, content: string, contentStart: number, lang: string | null): { literals: Array<{ start: number; end: number; value: string }>; parseErrors: boolean } {
  const sf = ts.createSourceFile(`block.${lang === "ts" || lang === "tsx" ? lang : "js"}`, content, ts.ScriptTarget.Latest, true, scriptKind(ts, lang));
  const parseErrors = ((sf as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics?.length ?? 0) > 0;
  const literals: Array<{ start: number; end: number; value: string }> = [];
  const calleeName = (call: TS.CallExpression): string | null => {
    const c = call.expression;
    if (ts.isIdentifier(c)) return c.text;
    if (ts.isPropertyAccessExpression(c)) return c.name.text;
    return null;
  };
  const excluded = (n: TS.Node): boolean => {
    const p = n.parent;
    if (!p) return false;
    if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isExternalModuleReference(p) || ts.isLiteralTypeNode(p) || ts.isImportTypeNode(p)) return true;
    if ((ts.isPropertyAssignment(p) || ts.isPropertySignature(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isEnumMember(p)) && p.name === n) return true;
    if (ts.isElementAccessExpression(p) && p.argumentExpression === n) return true;
    if (ts.isCallExpression(p) && p.arguments[0] === n && KEY_CALLEES.has(calleeName(p) ?? "")) return true;
    if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(p.operatorToken.kind)) return true;
    if (ts.isCaseClause(p)) return true;
    return false;
  };
  const visit = (n: TS.Node, depth: number): void => {
    if (depth > 400) return;
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && !excluded(n) && looksLinguistic(n.text)) {
      const s = n.getStart(sf) + 1;
      literals.push({ start: contentStart + s, end: contentStart + n.getEnd() - 1, value: n.text });
    } else if (ts.isTemplateExpression(n) && !excluded(n)) {
      const text = [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join(" {…} ");
      if (looksLinguistic(text)) literals.push({ start: contentStart + n.getStart(sf) + 1, end: contentStart + n.getEnd() - 1, value: text });
    }
    ts.forEachChild(n, (c) => visit(c, depth + 1));
  };
  visit(sf, 0);
  return { literals, parseErrors };
}

export function analyzeVueSfc(text: string, ctx: AdapterContext): AdapterResult {
  const sfc = parseSfc(text);
  const occurrences: Occurrence[] = [];
  const technical: Record<string, number> = {};
  const unsupportedRegions: Array<{ start: number; end: number; reason: string }> = [];
  const unsupportedSyntax: Record<string, number> = {};
  const report: VueFileReport = {
    blocks: sfc.blocks.map((b) => ({ type: b.type === "custom" ? `custom:${b.tag.slice(0, 40)}` : b.type, lang: b.lang, setup: b.setup, src: b.src !== null, startLine: b.startLine })),
    templateProcessed: false,
    templateProblem: sfc.templateProblem,
    scriptBlocksProcessed: 0,
    localizedExpressions: 0,
    unverifiedTranslationCalls: 0,
    dynamicExpressions: 0,
    scriptLiteralsNotExtracted: 0,
    unsupportedSyntax,
  };
  const note = (k: string): void => void (unsupportedSyntax[k] = (unsupportedSyntax[k] ?? 0) + 1);
  const tech = (k: string): void => void (technical[k] = (technical[k] ?? 0) + 1);
  if (!sfc.ok) {
    note("SFC_PARSE_FAILED");
    return { ok: true, occurrences: [], parseErrors: sfc.errors, frameworkSyntax: false, nodeCount: 0, limitExceeded: false, technical, unsupportedRegions: [{ start: 0, end: text.length, reason: "SFC_PARSE_FAILED" }], opaqueText: text, vue: report };
  }
  const opaque: string[] = [];
  const vueEvidenced = VUE_MECHANISMS.some((m) => ctx.mechanisms.has(m));
  const localizedStatus: OccurrenceStatus = vueEvidenced ? "ALREADY_LOCALIZED" : "UNCERTAIN";
  const scriptText = sfc.blocks.filter((b) => b.type === "script").map((b) => text.slice(b.contentStart, b.contentEnd)).join("\n");
  const composer = composerBindingsInScript(scriptText);

  // ---------- non-template blocks: never extraction sources
  for (const b of sfc.blocks) {
    if (b.type === "template") {
      if (sfc.templateProblem) {
        unsupportedRegions.push({ start: b.contentStart, end: b.contentEnd, reason: sfc.templateProblem });
        note(sfc.templateProblem.split(":")[0] as string);
        opaque.push(text.slice(b.contentStart, b.contentEnd));
      }
      continue;
    }
    opaque.push(text.slice(b.contentStart, b.contentEnd));
    if (b.type === "script") {
      if (b.src !== null) {
        note("EXTERNAL_SCRIPT_SRC");
        continue;
      }
      if (!ctx.ts) {
        unsupportedRegions.push({ start: b.contentStart, end: b.contentEnd, reason: "SCRIPT_NOT_ANALYZED" });
        continue;
      }
      const scan = scanScriptLiterals(ctx.ts, text.slice(b.contentStart, b.contentEnd), b.contentStart, b.lang);
      report.scriptBlocksProcessed += 1;
      if (scan.parseErrors) {
        unsupportedRegions.push({ start: b.contentStart, end: b.contentEnd, reason: "SCRIPT_PARSE_ERRORS" });
        note("SCRIPT_PARSE_ERRORS");
      }
      for (const l of scan.literals) {
        report.scriptLiteralsNotExtracted += 1;
        occurrences.push({
          kind: "text",
          tag: "script",
          attrName: null,
          start: l.start,
          end: l.end,
          nodeStart: l.start,
          nodeEnd: l.end,
          raw: text.slice(l.start, l.end),
          value: l.value,
          display: collapse(l.value),
          leadingWhitespace: "",
          trailingWhitespace: "",
          preformatted: true,
          hasEntities: false,
          ancestry: `script${b.setup ? "[setup]" : ""}`,
          parentId: 0,
          ownerSignature: "script|",
          ownerId: null,
          hints: [],
          status: "UNSUPPORTED",
          reason: "SCRIPT_STRING_LITERAL_NOT_EXTRACTED",
          language: null,
        });
      }
    } else if (b.type === "style") tech("style-block");
    else tech(b.tag === "i18n" ? "i18n-custom-block" : "custom-block");
  }
  if (sfc.templateProblem === "SFC_PARSE_FAILED") unsupportedRegions.push({ start: 0, end: text.length, reason: "SFC_PARSE_FAILED" });

  // ---------- template
  let nodeCount = 0;
  let limitExceeded = false;
  let nextId = 1;
  const ids = new WeakMap<object, number>();
  const idOf = (n: object): number => {
    let v = ids.get(n);
    if (v === undefined) {
      v = nextId++;
      ids.set(n, v);
    }
    return v;
  };
  const idCounts = new Map<string, number>();

  interface Frame {
    element: ElementNode | null;
    parent: Frame | null;
    path: string[];
    code: boolean;
    pre: boolean;
    translateNo: boolean;
    foreign: boolean;
    marker: { status: OccurrenceStatus; reason: string } | null;
    shadowed: ReadonlySet<string>;
  }

  const label = (e: ElementNode): string => {
    const id = getStaticAttr(e, "id");
    const cls = getStaticAttr(e, "class")?.trim().split(/\s+/)[0];
    return `${e.tag}${id ? `#${id}` : ""}${cls ? `.${cls}` : ""}`.slice(0, 60);
  };
  const signature = (e: ElementNode): string =>
    e.tag +
    "|" +
    e.props
      .map((p) => (p.type === NODE.ATTRIBUTE ? `${p.name}=${p.value?.content ?? ""}` : `${p.rawName ?? p.name}=${p.exp && p.exp.type === NODE.SIMPLE_EXPRESSION ? p.exp.content : ""}`))
      .sort()
      .join("&");
  const isWs = (s: string): boolean => !/[^\t\n\f\r ]/.test(s);
  const textual = (n: TemplateChildNode): boolean => {
    if (n.type === NODE.TEXT) return !isWs(n.content);
    if (n.type === NODE.INTERPOLATION) return true;
    if (n.type === NODE.ELEMENT) return n.tag !== "br" && (n.tagType !== TAG_TYPE.ELEMENT ? n.children.length > 0 : n.children.some(textual));
    return false;
  };

  /** Translation calls / literals inside a template expression (data-only inspection of the Babel tree). */
  const inspect = (ast: BabelNode, shadowed: ReadonlySet<string>): { translations: number; unverified: number; literals: string[]; complete: boolean } => {
    let translations = 0;
    let unverified = 0;
    const literals: string[] = [];
    const keyArgs = new Set<BabelNode>();
    const complete = walkBabel(ast, (n) => {
      if (n.type === "CallExpression") {
        const callee = n.callee as BabelNode;
        let kind: "translation" | "unverified" | null = null;
        if (callee.type === "Identifier" && typeof callee.name === "string" && !shadowed.has(callee.name)) {
          if (VUE_I18N_GLOBAL_FUNCTIONS.has(callee.name) || composer.has(callee.name)) kind = "translation";
          else if (VUE_I18N_KEY_FUNCTIONS.has(callee.name)) kind = "unverified";
        } else if (callee.type === "MemberExpression" && (callee.object as BabelNode).type === "Identifier" && (callee.object as BabelNode).name === "$i18n" && (callee.property as BabelNode).type === "Identifier" && VUE_I18N_KEY_FUNCTIONS.has((callee.property as BabelNode).name as string)) kind = "translation";
        if (kind) {
          if (kind === "translation") translations += 1;
          else unverified += 1;
          const first = (n.arguments as BabelNode[] | undefined)?.[0];
          if (first) keyArgs.add(first);
        }
      }
      if (keyArgs.has(n)) return false; // the key argument is a key, not visible text
      const lit = literalString(n);
      if (lit !== null && (looksLinguistic(lit) || /^\p{Lu}\p{Ll}+$/u.test(lit.trim()))) literals.push(lit);
      if (n.type === "TemplateLiteral" && lit === null) {
        const parts = ((n.quasis as BabelNode[]) ?? []).map((q) => ((q.value as { cooked?: string | null } | undefined)?.cooked ?? "")).join(" {…} ");
        if (looksLinguistic(parts)) literals.push(parts);
      }
      return true;
    });
    return { translations, unverified, literals, complete };
  };

  const base = (frame: Frame, owner: ElementNode | null): Pick<Occurrence, "ancestry" | "parentId" | "ownerSignature" | "ownerId"> => ({
    ancestry: frame.path.slice(-6).join(" > "),
    parentId: frame.parent?.element ? idOf(frame.parent.element) : 0,
    ownerSignature: owner ? signature(owner) : "#template",
    ownerId: owner ? (getStaticAttr(owner, "id") ?? null) : null,
  });

  const expressionOccurrence = (frame: Frame, owner: ElementNode, kind: "text" | "attribute", attrName: string | null, exp: SimpleExpressionNode, nodeStart: number, nodeEnd: number): void => {
    const ast = expressionAst(exp);
    const content = exp.content.trim();
    const push = (status: OccurrenceStatus, reason: string, display: string): void => {
      occurrences.push({
        kind,
        tag: owner.tag,
        attrName,
        start: exp.loc.start.offset,
        end: exp.loc.end.offset,
        nodeStart,
        nodeEnd,
        raw: text.slice(exp.loc.start.offset, exp.loc.end.offset),
        value: content,
        display: display.slice(0, 500),
        leadingWhitespace: "",
        trailingWhitespace: "",
        preformatted: true,
        hasEntities: false,
        ...base(frame, owner),
        hints: [],
        status,
        reason,
        language: null,
      });
    };
    if (ast === "ERROR") {
      note("EXPRESSION_PARSE_ERROR");
      return push("UNSUPPORTED", "EXPRESSION_PARSE_ERROR", content);
    }
    if (ast === null) return void (report.dynamicExpressions += 1);
    const r = inspect(ast, frame.shadowed);
    if (!r.complete) {
      note("EXPRESSION_TOO_DEEP");
      return push("UNSUPPORTED", "EXPRESSION_TOO_DEEP", content);
    }
    if (r.literals.length > 0) {
      note("STRING_LITERAL_IN_EXPRESSION");
      return push("UNSUPPORTED", "STRING_LITERAL_IN_EXPRESSION", r.literals.join(" | "));
    }
    if (r.translations > 0 && r.unverified === 0) {
      report.localizedExpressions += 1;
      return push(localizedStatus, vueEvidenced ? "VUE_I18N_EXPRESSION" : "VUE_I18N_EXPRESSION_WITHOUT_MECHANISM_EVIDENCE", content);
    }
    if (r.unverified > 0) {
      report.unverifiedTranslationCalls += 1;
      return push("UNCERTAIN", "UNVERIFIED_TRANSLATION_FUNCTION", content);
    }
    report.dynamicExpressions += 1;
  };

  const classifyValue = (value: string): { status: OccurrenceStatus; reason: string | null; language: LanguageClass | null } => {
    const t = technicalTokenReason(value);
    if (t) return { status: "TECHNICAL", reason: t, language: null };
    const language = classifyLanguage(value);
    if (language === "NON_LINGUISTIC") return { status: "TECHNICAL", reason: "NON_LINGUISTIC", language };
    return { status: "CANDIDATE_CONTEXT", reason: null, language };
  };

  const visitProps = (e: ElementNode, frame: Frame): void => {
    const component = e.tagType === TAG_TYPE.COMPONENT;
    const i18nT = I18N_T_COMPONENTS.has(e.tag);
    const boundType = directives(e).some((d) => d.name === "bind" && d.arg?.type === NODE.SIMPLE_EXPRESSION && d.arg.isStatic && d.arg.content === "type");
    for (const p of e.props) {
      if (p.type === NODE.ATTRIBUTE) {
        const n = p.name;
        if (!p.value) continue;
        if (i18nT || n.startsWith("i18n")) {
          tech(n);
          continue;
        }
        const userFacing = component ? GENERAL_ATTRS.has(n) : userFacingAttribute(e.tag, n, (x) => getStaticAttr(e, x));
        const vs0 = p.value.loc.start.offset;
        const ve0 = p.value.loc.end.offset;
        const q = text[vs0];
        const quoted = (q === '"' || q === "'") && text[ve0 - 1] === q && ve0 - vs0 >= 2;
        const vs = quoted ? vs0 + 1 : vs0;
        const ve = quoted ? ve0 - 1 : ve0;
        const raw = text.slice(vs, ve);
        const value = p.value.content;
        let cls: { status: OccurrenceStatus; reason: string | null; language: LanguageClass | null };
        if (!userFacing) {
          if (n === "value" && e.tag === "input" && boundType && /\p{L}/u.test(value)) cls = { status: "UNCERTAIN", reason: "DYNAMIC_INPUT_TYPE", language: null };
          else if (component && !TECHNICAL_ATTRS.has(n) && !n.startsWith("data-") && !n.startsWith("aria-") && /\p{L}/u.test(value) && !technicalTokenReason(value)) cls = { status: "UNCERTAIN", reason: "UNKNOWN_COMPONENT_PROPERTY", language: null };
          else {
            tech(n.startsWith("data-") ? "data-*" : n);
            continue;
          }
        } else if (ve <= vs) continue;
        else if (frame.translateNo) cls = { status: "TECHNICAL", reason: "TRANSLATE_NO", language: null };
        else if (frame.foreign) cls = { status: "UNSUPPORTED", reason: "SVG_OR_MATHML", language: null };
        else cls = classifyValue(value);
        occurrences.push({
          kind: "attribute",
          tag: e.tag,
          attrName: n,
          start: vs,
          end: ve,
          nodeStart: p.loc.start.offset,
          nodeEnd: p.loc.end.offset,
          raw,
          value,
          display: value,
          leadingWhitespace: "",
          trailingWhitespace: "",
          preformatted: true,
          hasEntities: raw.includes("&"),
          ...base(frame, e),
          hints: cls.status === "CANDIDATE_CONTEXT" && looksLikeIdentifier(value) ? ["LOOKS_LIKE_IDENTIFIER"] : [],
          status: cls.status,
          reason: cls.reason,
          language: cls.language,
          replacement: { kind: "vue-attribute-value", quote: quoted && (q === '"' || q === "'") ? q : null, outerQuote: null },
        });
        continue;
      }
      // Directives.
      const d: DirectiveNode = p;
      const exp = d.exp && d.exp.type === NODE.SIMPLE_EXPRESSION ? d.exp : null;
      if (d.name === "bind") {
        const arg = d.arg && d.arg.type === NODE.SIMPLE_EXPRESSION ? d.arg : null;
        if (!arg || !arg.isStatic || !exp) {
          report.dynamicExpressions += 1;
          continue;
        }
        const target = arg.content;
        if (i18nT) {
          tech(`:${target}`);
          continue;
        }
        const userFacing = component ? GENERAL_ATTRS.has(target) : userFacingAttribute(e.tag, target, (x) => getStaticAttr(e, x));
        const componentProp = component && !userFacing && !TECHNICAL_ATTRS.has(target) && !target.startsWith("data-") && !target.startsWith("aria-");
        if (!userFacing && !componentProp) {
          tech(`:${target}`);
          continue;
        }
        const ast = expressionAst(exp);
        const lit = ast && ast !== "ERROR" ? literalString(ast) : null;
        if (lit !== null) {
          const rawExp = text.slice(exp.loc.start.offset, exp.loc.end.offset);
          const lead = /^\s*/.exec(rawExp)?.[0].length ?? 0;
          const inner = rawExp.trim();
          const q = inner[0] as string;
          const body = inner.slice(1, -1);
          const outer = text[exp.loc.start.offset - 1];
          const clean = ["'", '"', "`"].includes(q) && inner.length >= 2 && inner.endsWith(q) && !body.includes("\\") && !body.includes(q) && !body.includes("&") && !(q === "`" && body.includes("${")) && body === lit;
          const cls: { status: OccurrenceStatus; reason: string | null; language: LanguageClass | null } = !clean
            ? { status: "UNSUPPORTED", reason: rawExp.includes("&") ? "ENTITY_IN_BOUND_EXPRESSION" : "BOUND_LITERAL_ESCAPES", language: null }
            : !userFacing
              ? /\p{L}/u.test(lit) && !technicalTokenReason(lit)
                ? { status: "UNCERTAIN", reason: "UNKNOWN_COMPONENT_PROPERTY", language: null }
                : { status: "TECHNICAL", reason: "NON_LINGUISTIC", language: null }
              : frame.translateNo
                ? { status: "TECHNICAL", reason: "TRANSLATE_NO", language: null }
                : frame.foreign
                  ? { status: "UNSUPPORTED", reason: "SVG_OR_MATHML", language: null }
                  : classifyValue(lit);
          if (!clean) note(cls.reason as string);
          if (lit.length === 0) continue;
          const start = clean ? exp.loc.start.offset + lead + 1 : exp.loc.start.offset;
          const end = clean ? start + body.length : exp.loc.end.offset;
          occurrences.push({
            kind: "attribute",
            tag: e.tag,
            attrName: target,
            start,
            end,
            nodeStart: d.loc.start.offset,
            nodeEnd: d.loc.end.offset,
            raw: text.slice(start, end),
            value: lit,
            display: lit,
            leadingWhitespace: "",
            trailingWhitespace: "",
            preformatted: true,
            hasEntities: false,
            ...base(frame, e),
            hints: cls.status === "CANDIDATE_CONTEXT" && looksLikeIdentifier(lit) ? ["LOOKS_LIKE_IDENTIFIER", "BOUND_STRING_LITERAL"] : ["BOUND_STRING_LITERAL"],
            status: cls.status,
            reason: cls.reason,
            language: cls.language,
            replacement: { kind: "vue-bound-string-literal", quote: q as '"' | "'" | "`", outerQuote: outer === '"' || outer === "'" ? outer : null },
          });
          continue;
        }
        if (componentProp) {
          // Dynamic component props are data flow, not visible-text evidence; literals inside them are uncertain.
          const r = ast && ast !== "ERROR" ? inspect(ast, frame.shadowed) : null;
          if (r && r.literals.length > 0) {
            occurrences.push({
              kind: "attribute",
              tag: e.tag,
              attrName: target,
              start: exp.loc.start.offset,
              end: exp.loc.end.offset,
              nodeStart: d.loc.start.offset,
              nodeEnd: d.loc.end.offset,
              raw: text.slice(exp.loc.start.offset, exp.loc.end.offset),
              value: exp.content.trim(),
              display: r.literals.join(" | ").slice(0, 500),
              leadingWhitespace: "",
              trailingWhitespace: "",
              preformatted: true,
              hasEntities: false,
              ...base(frame, e),
              hints: [],
              status: "UNCERTAIN",
              reason: "UNKNOWN_COMPONENT_PROPERTY",
              language: null,
            });
          } else if (r && r.translations > 0) report.localizedExpressions += 1;
          else report.dynamicExpressions += 1;
          continue;
        }
        expressionOccurrence(frame, e, "attribute", target, exp, d.loc.start.offset, d.loc.end.offset);
        continue;
      }
      if (d.name === "t") {
        report.localizedExpressions += 1;
        continue;
      }
      if ((d.name === "text" || d.name === "html") && exp) {
        expressionOccurrence(frame, e, "text", `v-${d.name}`, exp, d.loc.start.offset, d.loc.end.offset);
        continue;
      }
      if (d.name === "on" && exp) {
        const ast = expressionAst(exp);
        const r = ast && ast !== "ERROR" ? inspect(ast, frame.shadowed) : null;
        if (r && r.literals.length > 0) {
          note("STRING_LITERAL_IN_EVENT_HANDLER");
          occurrences.push({
            kind: "attribute",
            tag: e.tag,
            attrName: d.rawName ?? "v-on",
            start: exp.loc.start.offset,
            end: exp.loc.end.offset,
            nodeStart: d.loc.start.offset,
            nodeEnd: d.loc.end.offset,
            raw: text.slice(exp.loc.start.offset, exp.loc.end.offset),
            value: exp.content.trim(),
            display: r.literals.join(" | ").slice(0, 500),
            leadingWhitespace: "",
            trailingWhitespace: "",
            preformatted: true,
            hasEntities: false,
            ...base(frame, e),
            hints: [],
            status: "UNSUPPORTED",
            reason: "STRING_LITERAL_IN_EVENT_HANDLER",
            language: null,
          });
        }
        continue;
      }
      tech(`v-${d.name}`);
    }
  };

  const walk = (node: TemplateChildNode, frame: Frame, depth: number): void => {
    if (limitExceeded) return;
    nodeCount += 1;
    if (nodeCount > ctx.maxNodes || depth > 400) {
      limitExceeded = true;
      return;
    }
    if (node.type === NODE.COMMENT) return void tech("comment");
    if (node.type === NODE.INTERPOLATION) {
      if (frame.marker?.reason === "V_PRE_RAW_CONTENT") return;
      const parent = frame.element as ElementNode;
      if (node.content.type === NODE.SIMPLE_EXPRESSION) expressionOccurrence(frame, parent, "text", null, node.content, node.loc.start.offset, node.loc.end.offset);
      return;
    }
    if (node.type === NODE.TEXT) {
      const t: TextNode = node;
      if (isWs(t.content)) return;
      const parentEl = frame.element;
      if (parentEl && SKIP_CONTENT.has(parentEl.tag)) return void tech(`${parentEl.tag}-content`);
      const rawNode = text.slice(t.loc.start.offset, t.loc.end.offset);
      const lead = /^[\t\n\f\r ]*/.exec(rawNode)?.[0] ?? "";
      const trail = /[\t\n\f\r ]*$/.exec(rawNode.slice(lead.length))?.[0] ?? "";
      const start = t.loc.start.offset + lead.length;
      const end = t.loc.end.offset - trail.length;
      const raw = text.slice(start, end);
      const value = t.content.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, "");
      const entityMismatch = raw.includes("&") && decodeFragmentText(raw).replace(/\r\n?/g, "\n") !== value.replace(/\r\n?/g, "\n");
      const display = frame.pre ? value : collapse(value);
      let cls: { status: OccurrenceStatus; reason: string | null; language: LanguageClass | null };
      if (entityMismatch) cls = { status: "UNSUPPORTED", reason: "ENTITY_BOUNDARY_AMBIGUITY", language: null };
      else if (frame.translateNo) cls = { status: "TECHNICAL", reason: "TRANSLATE_NO", language: null };
      else if (frame.code) cls = { status: "TECHNICAL", reason: "CODE_ELEMENT", language: null };
      else if (frame.foreign) cls = { status: "UNSUPPORTED", reason: "SVG_OR_MATHML", language: null };
      else if (frame.marker) cls = { ...frame.marker, language: null };
      else cls = classifyValue(display);
      let reason = cls.reason;
      let status = cls.status;
      if (status === "CANDIDATE_CONTEXT" && parentEl) {
        const siblings = parentEl.children;
        const grand = frame.parent?.element ?? null;
        if (siblings.some((c) => c.type === NODE.INTERPOLATION)) [status, reason] = ["UNSUPPORTED", "MIXED_INTERPOLATION"];
        else if (siblings.filter((c) => c.type === NODE.TEXT && !isWs(c.content)).length > 1 || siblings.some((c) => c.type === NODE.ELEMENT && textual(c))) [status, reason] = ["UNSUPPORTED", "MIXED_INLINE_CONTENT"];
        else if (INLINE.has(parentEl.tag) && grand !== null && grand.children.some((c) => (c.type === NODE.TEXT && !isWs(c.content)) || c.type === NODE.INTERPOLATION)) [status, reason] = ["UNSUPPORTED", "MIXED_INLINE_CONTENT"];
      }
      if (status === "UNSUPPORTED" && reason) note(reason);
      occurrences.push({
        kind: "text",
        tag: parentEl?.tag ?? "#template",
        attrName: null,
        start,
        end,
        nodeStart: t.loc.start.offset,
        nodeEnd: t.loc.end.offset,
        raw,
        value,
        display,
        leadingWhitespace: lead,
        trailingWhitespace: trail,
        preformatted: frame.pre,
        hasEntities: raw.includes("&"),
        ...base(frame, parentEl),
        hints: status === "CANDIDATE_CONTEXT" && looksLikeIdentifier(display) ? ["LOOKS_LIKE_IDENTIFIER"] : [],
        status,
        reason,
        language: cls.language,
        replacement: { kind: "vue-text", quote: null, outerQuote: null },
      });
      return;
    }
    if (node.type !== NODE.ELEMENT) return;
    const e = node;
    const ownId = getStaticAttr(e, "id");
    if (ownId !== undefined) idCounts.set(ownId, (idCounts.get(ownId) ?? 0) + 1);
    const dirs = directives(e);
    const tr = getStaticAttr(e, "translate");
    let marker = frame.marker;
    if (I18N_T_COMPONENTS.has(e.tag)) {
      report.localizedExpressions += 1;
      marker = { status: "UNSUPPORTED", reason: "I18N_T_SLOT_CONTENT" };
    } else if (dirs.some((d) => d.name === "t")) marker = { status: localizedStatus, reason: "VUE_I18N_DIRECTIVE_MARKER" };
    else if (/^<[^\s>/]+[^>]*?\sv-pre(?=[\s/>=])/.test(text.slice(e.loc.start.offset, e.children[0]?.loc.start.offset ?? e.loc.end.offset))) marker = { status: "UNSUPPORTED", reason: "V_PRE_RAW_CONTENT" };
    else if (dirs.some((d) => d.name === "html" || d.name === "text")) marker = { status: "UNSUPPORTED", reason: "CONTENT_REPLACED_BY_DIRECTIVE" };
    const shadow = declaredTemplateNames(e);
    const next: Frame = {
      element: e,
      parent: frame,
      path: [...frame.path, label(e)],
      code: frame.code || CODE_ELEMENTS.has(e.tag),
      pre: frame.pre || PREFORMATTED.has(e.tag) || /white-space\s*:\s*(pre|pre-wrap|pre-line|break-spaces)\b/i.test(getStaticAttr(e, "style") ?? ""),
      translateNo: tr !== undefined && tr.toLowerCase() === "no" ? true : tr?.toLowerCase() === "yes" ? false : frame.translateNo,
      foreign: frame.foreign || Number(e.ns) !== Number(NS.HTML),
      marker,
      shadowed: shadow.length > 0 ? new Set([...frame.shadowed, ...shadow]) : frame.shadowed,
    };
    visitProps(e, next);
    for (const c of e.children) walk(c, next, depth + 1);
  };

  if (sfc.template) {
    report.templateProcessed = true;
    const rootFrame: Frame = { element: sfc.template, parent: null, path: ["template"], code: false, pre: false, translateNo: false, foreign: false, marker: null, shadowed: new Set() };
    for (const c of sfc.template.children) walk(c, rootFrame, 1);
  }
  for (const o of occurrences) if (o.ownerId !== null && idCounts.get(o.ownerId) !== 1) o.ownerId = null;
  occurrences.sort((a, b) => a.start - b.start || a.end - b.end);
  return {
    ok: !limitExceeded,
    occurrences: limitExceeded ? [] : occurrences,
    parseErrors: [...new Set(sfc.errors)].sort(),
    frameworkSyntax: false,
    nodeCount,
    limitExceeded,
    technical,
    unsupportedRegions,
    opaqueText: opaque.join("\n"),
    vue: report,
  };
}
