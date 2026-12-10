import { parse, parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import type * as TS from "typescript";
import { classifyLanguage, looksLikeIdentifier, technicalTokenReason, type LanguageClass } from "./language.js";

/**
 * Standard HTML extraction adapter (EXTRACTION_POLICY §3–§6).
 *
 * Parses with parse5 (WHATWG tokenizer/tree builder, source locations on)
 * WITHOUT executing anything: no scripts, no templates, no DOM. Offsets are
 * zero-based, half-open UTF-16 code-unit offsets into the decoded source text
 * (BOM excluded) — the Git scope engine convention — and always refer to the original
 * text (CRLF and entities untouched).
 *
 * Framework templates (Angular, Vue, Svelte…) are NOT supported: framework
 * syntax found in a node makes that node UNSUPPORTED and the file PARTIAL.
 */

export type OccurrenceStatus = "CANDIDATE_CONTEXT" | "TECHNICAL" | "ALREADY_LOCALIZED" | "UNSUPPORTED" | "UNCERTAIN";

export interface Occurrence {
  kind: "text" | "attribute";
  /** Element owning the text node or attribute. */
  tag: string;
  attrName: string | null;
  /** Editable span: trimmed text (text nodes) or the attribute value without quotes. */
  start: number;
  end: number;
  /** Read span: the whole text node or `name="value"` attribute. */
  nodeStart: number;
  nodeEnd: number;
  raw: string;
  /** Decoded value of the editable span (entities decoded, never normalized otherwise). */
  value: string;
  /** Comparison value: decoded; ASCII whitespace collapsed for non-preformatted text. */
  display: string;
  leadingWhitespace: string;
  trailingWhitespace: string;
  preformatted: boolean;
  hasEntities: boolean;
  ancestry: string;
  /** Identity of the owner element's parent (siblings share it). */
  parentId: number;
  /** Owner element tag + sorted static attributes (for identical-sibling detection). */
  ownerSignature: string;
  /** The owner element's `id` when it is unique in this file (stable identity evidence), else null. */
  ownerId: string | null;
  /** Review hints that never exclude the occurrence (e.g. LOOKS_LIKE_IDENTIFIER). */
  hints: string[];
  status: OccurrenceStatus;
  reason: string | null;
  language: LanguageClass | null;
  /** Replacement context for non-HTML adapters (absent = HTML text/attribute value). */
  replacement?: { kind: "vue-text" | "vue-attribute-value" | "vue-bound-string-literal"; quote: '"' | "'" | "`" | null; outerQuote: '"' | "'" | null };
}

export interface AdapterContext {
  /** Localization mechanisms evidenced by the repository profile (code-confirmed or declared). */
  mechanisms: ReadonlySet<string>;
  /** Frameworks evidenced for the file's application root. */
  frameworks: ReadonlySet<string>;
  maxNodes: number;
  /** TypeScript parser module (syntax trees only) for Vue `<script>` literal detection; absent ⇒ scripts are reported unanalysed. */
  ts?: typeof TS;
}

export interface AdapterResult {
  ok: boolean;
  occurrences: Occurrence[];
  /** Parse errors that weaken structural trust (benign ones filtered). */
  parseErrors: string[];
  frameworkSyntax: boolean;
  nodeCount: number;
  limitExceeded: boolean;
  /** Technical attributes/comments seen, by name (for coverage summaries). */
  technical: Record<string, number>;
  /** Regions whose content could not be analysed (e.g. an unsupported Vue template language); intersecting changes make coverage PARTIAL. */
  unsupportedRegions?: Array<{ start: number; end: number; reason: string }>;
  /** Content never parsed into occurrences (script/style/custom blocks): plain-text move evidence only. */
  opaqueText?: string;
  /** Adapter-specific processing report (Vue SFC: blocks, expressions, mechanisms). */
  vue?: VueFileReport;
}

export interface VueFileReport {
  blocks: Array<{ type: string; lang: string | null; setup: boolean; src: boolean; startLine: number }>;
  templateProcessed: boolean;
  templateProblem: string | null;
  scriptBlocksProcessed: number;
  localizedExpressions: number;
  unverifiedTranslationCalls: number;
  dynamicExpressions: number;
  scriptLiteralsNotExtracted: number;
  unsupportedSyntax: Record<string, number>;
}

export const HTML_ADAPTER = Object.freeze({
  id: "html",
  version: 1,
  formats: [".html", ".htm"],
  contexts: ["text nodes", "placeholder", "title", "alt (img/area/input[type=image])", "aria-label", "aria-description", "aria-placeholder", "aria-roledescription", "aria-valuetext", "value (input[type=submit|reset|button])", "label (option/optgroup/track)", "meta description / og:title / og:description / twitter:title / twitter:description content"],
  coordinates: "zero-based half-open UTF-16 code-unit offsets into the decoded text (UTF-8 BOM excluded); line/column 1-based, column in UTF-16 units; byte offsets reported separately",
  unsupported: ["framework template syntax (Angular/Vue/Svelte bindings, {{ }}, control flow)", "server templates ({% %}, <% %>, ${ })", "mixed inline content (text split by inline elements)", "SVG and MathML text", "script/style content (never extracted)"],
});

const BENIGN_PARSE_ERRORS = new Set(["missing-doctype", "non-void-html-element-start-tag-with-trailing-solidus"]);
export const SKIP_CONTENT: ReadonlySet<string> = new Set(["script", "style", "noscript", "iframe", "noembed", "noframes", "xmp", "plaintext"]);
export const CODE_ELEMENTS: ReadonlySet<string> = new Set(["code", "kbd", "samp", "var"]);
export const PREFORMATTED: ReadonlySet<string> = new Set(["pre", "textarea", "listing"]);
export const INLINE: ReadonlySet<string> = new Set(["a", "abbr", "b", "bdi", "bdo", "br", "cite", "code", "data", "dfn", "em", "i", "kbd", "mark", "q", "s", "samp", "small", "span", "strong", "sub", "sup", "time", "u", "var", "wbr"]);
export const GENERAL_ATTRS: ReadonlySet<string> = new Set(["title", "aria-label", "aria-description", "aria-placeholder", "aria-roledescription", "aria-valuetext"]);
export const TECHNICAL_ATTRS: ReadonlySet<string> = new Set(["class", "id", "style", "href", "src", "srcset", "action", "method", "name", "type", "role", "for", "rel", "target", "lang", "dir", "width", "height", "slot", "key", "ref", "tabindex", "autocomplete", "loading", "integrity", "crossorigin", "form", "pattern", "min", "max", "step"]);
const BINDING_ATTR = /^(\[|\(|\*|#|@|:|v-|x-|on:|bind:|let-|ng-)/;
const TEMPLATE_EXPRESSION = /\{\{|\}\}|\{%|%\}|<%|%>|\$\{/;
const LOCALIZED_PIPE = /^\{\{\s*(['"])[^'"]*\1\s*\|\s*(translate|transloco)\b[^}]*\}\}$/;
const ASCII_WS = /[\t\n\f\r ]/;

type Node = DefaultTreeAdapterTypes.ChildNode | DefaultTreeAdapterTypes.ParentNode;
type Element = DefaultTreeAdapterTypes.Element;

/** Static user-facing attribute allowlist shared by the HTML and Vue adapters (EXTRACTION_POLICY §4). */
export function userFacingAttribute(tag: string, name: string, attrOf: (n: string) => string | undefined): boolean {
  const type = (attrOf("type") ?? "").toLowerCase();
  return (
    GENERAL_ATTRS.has(name) ||
    (name === "placeholder" && (tag === "input" || tag === "textarea")) ||
    (name === "alt" && (tag === "img" || tag === "area" || (tag === "input" && type === "image"))) ||
    (name === "value" && tag === "input" && ["submit", "reset", "button"].includes(type)) ||
    (name === "label" && ["option", "optgroup", "track"].includes(tag)) ||
    (name === "content" &&
      tag === "meta" &&
      (["description", "twitter:title", "twitter:description"].includes((attrOf("name") ?? "").toLowerCase()) || ["og:title", "og:description"].includes((attrOf("property") ?? "").toLowerCase())))
  );
}

function isElement(n: Node): n is Element {
  return "tagName" in n;
}

function attr(e: Element, name: string): string | undefined {
  return e.attrs.find((a) => a.name === name)?.value;
}

function hasAttr(e: Element, name: string): boolean {
  return e.attrs.some((a) => a.name === name);
}

export function collapse(s: string): string {
  return s.replace(/[\t\n\f\r ]+/g, " ").replace(/^ | $/g, "");
}

/** Pipe-based localization markers recognized only when the profile evidences the mechanism. */
function pipeMechanism(pipe: string): string {
  return pipe === "transloco" ? "transloco" : "ngx-translate";
}

function elementLabel(e: Element): string {
  const id = attr(e, "id");
  const cls = attr(e, "class")?.trim().split(/\s+/)[0];
  return `${e.tagName}${id ? `#${id}` : ""}${cls ? `.${cls}` : ""}`.slice(0, 60);
}

export function decodeFragmentText(raw: string): string {
  // Decoding a trimmed raw slice independently: parse it as a text-only fragment (no tags in raw text).
  const f = parseFragment(raw);
  return f.childNodes.map((c) => ("value" in c && c.nodeName === "#text" ? c.value : "")).join("");
}

export function analyzeHtml(text: string, ctx: AdapterContext): AdapterResult {
  const errors: string[] = [];
  const isDocument = /^\s*(<!--[\s\S]*?-->\s*)*(<!doctype|<html[\s>])/i.test(text);
  const opts = { sourceCodeLocationInfo: true, onParseError: (e: { code: string }) => void (BENIGN_PARSE_ERRORS.has(e.code) ? undefined : errors.push(e.code)) };
  const root = isDocument ? parse(text, opts) : parseFragment(text, opts);
  const occurrences: Occurrence[] = [];
  const technical: Record<string, number> = {};
  let nodeCount = 0;
  let limitExceeded = false;
  let frameworkSyntax = false;
  let nextId = 1;
  const idCounts = new Map<string, number>();
  const ids = new WeakMap<object, number>();
  const idOf = (n: object): number => {
    let v = ids.get(n);
    if (v === undefined) {
      v = nextId++;
      ids.set(n, v);
    }
    return v;
  };
  const tech = (k: string): void => {
    technical[k] = (technical[k] ?? 0) + 1;
  };
  const localizedBy = (mechanism: string): OccurrenceStatus => (ctx.mechanisms.has(mechanism) ? "ALREADY_LOCALIZED" : "UNCERTAIN");
  const svelte = ctx.frameworks.has("svelte") || ctx.frameworks.has("sveltekit");

  const hasDirectText = (e: Element): boolean => e.childNodes.some((c) => c.nodeName === "#text" && /[^\t\n\f\r ]/.test((c as DefaultTreeAdapterTypes.TextNode).value));
  const hasTextContent = (n: Node): boolean => {
    if (n.nodeName === "#text") return /[^\t\n\f\r ]/.test((n as DefaultTreeAdapterTypes.TextNode).value);
    return "childNodes" in n && n.childNodes.some(hasTextContent);
  };

  interface Frame {
    element: Element | null;
    parent: Frame | null;
    path: string[];
    code: boolean;
    pre: boolean;
    translateNo: boolean;
    foreign: boolean;
    marker: { status: OccurrenceStatus; reason: string } | null;
  }

  const classifyText = (display: string, frame: Frame): { status: OccurrenceStatus; reason: string | null; language: LanguageClass | null } => {
    if (frame.translateNo) return { status: "TECHNICAL", reason: "TRANSLATE_NO", language: null };
    if (frame.code) return { status: "TECHNICAL", reason: "CODE_ELEMENT", language: null };
    if (frame.foreign) return { status: "UNSUPPORTED", reason: "SVG_OR_MATHML", language: null };
    if (frame.marker) return { ...frame.marker, language: null };
    if (TEMPLATE_EXPRESSION.test(display) || (svelte && /[{}]/.test(display))) {
      frameworkSyntax = true;
      const m = LOCALIZED_PIPE.exec(display.trim());
      if (m) return { status: localizedBy(pipeMechanism(m[2] as string)), reason: "LOCALIZATION_PIPE_EXPRESSION", language: null };
      return { status: "UNSUPPORTED", reason: "TEMPLATE_EXPRESSION_OR_INTERPOLATION", language: null };
    }
    const technicalReason = technicalTokenReason(display);
    if (technicalReason) return { status: "TECHNICAL", reason: technicalReason, language: null };
    const language = classifyLanguage(display);
    if (language === "NON_LINGUISTIC") return { status: "TECHNICAL", reason: "NON_LINGUISTIC", language };
    return { status: "CANDIDATE_CONTEXT", reason: null, language };
  };

  const ownerSignature = (e: Element): string =>
    e.tagName +
    "|" +
    e.attrs
      .map((a) => `${a.name}=${a.value}`)
      .sort()
      .join("&");

  const pushAttr = (e: Element, frame: Frame, name: string, value: string, parentId: number): void => {
    const loc = e.sourceCodeLocation?.attrs?.[name];
    if (!loc) return;
    const nodeRaw = text.slice(loc.startOffset, loc.endOffset);
    const eq = nodeRaw.indexOf("=");
    if (eq < 0) return; // attribute without a value
    let vs = loc.startOffset + eq + 1;
    let ve = loc.endOffset;
    while (vs < ve && ASCII_WS.test(text[vs] as string)) vs += 1;
    const q = text[vs];
    if (q === '"' || q === "'") {
      vs += 1;
      ve -= 1;
    }
    if (ve <= vs) return;
    const raw = text.slice(vs, ve);
    let status: OccurrenceStatus = "CANDIDATE_CONTEXT";
    let reason: string | null = null;
    let language: LanguageClass | null = null;
    if (frame.translateNo) [status, reason] = ["TECHNICAL", "TRANSLATE_NO"];
    else if (frame.foreign) [status, reason] = ["UNSUPPORTED", "SVG_OR_MATHML"];
    else if (hasAttr(e, `i18n-${name}`)) [status, reason] = [localizedBy("angular-localize"), "ANGULAR_I18N_ATTRIBUTE_MARKER"];
    else if (TEMPLATE_EXPRESSION.test(value) || (svelte && /[{}]/.test(value))) {
      frameworkSyntax = true;
      [status, reason] = ["UNSUPPORTED", "TEMPLATE_EXPRESSION_OR_INTERPOLATION"];
    } else {
      const t = technicalTokenReason(value);
      language = classifyLanguage(value);
      if (t) [status, reason, language] = ["TECHNICAL", t, null];
      else if (language === "NON_LINGUISTIC") [status, reason] = ["TECHNICAL", "NON_LINGUISTIC"];
    }
    occurrences.push({
      kind: "attribute",
      tag: e.tagName,
      attrName: name,
      start: vs,
      end: ve,
      nodeStart: loc.startOffset,
      nodeEnd: loc.endOffset,
      raw,
      value,
      display: value,
      leadingWhitespace: "",
      trailingWhitespace: "",
      preformatted: true,
      hasEntities: raw.includes("&"),
      ancestry: [...frame.path].slice(-6).join(" > "),
      parentId,
      ownerSignature: ownerSignature(e),
      ownerId: attr(e, "id") ?? null,
      hints: status === "CANDIDATE_CONTEXT" && looksLikeIdentifier(value) ? ["LOOKS_LIKE_IDENTIFIER"] : [],
      status,
      reason,
      language,
    });
  };

  const visitAttributes = (e: Element, frame: Frame, parentId: number): void => {
    const custom = e.tagName.includes("-");
    for (const a of e.attrs) {
      const n = a.name;
      if (BINDING_ATTR.test(n)) {
        frameworkSyntax = true;
        const target = n.replace(/^\[|\]$|^:|^v-bind:/g, "");
        if (GENERAL_ATTRS.has(target) || ["placeholder", "alt", "value", "label", "text", "innerText", "innerHTML"].includes(target)) {
          const m = /(['"])[^'"]*\1\s*\|\s*(translate|transloco)\b/.exec(a.value);
          const loc = e.sourceCodeLocation?.attrs?.[n];
          if (loc && a.value.trim()) {
            occurrences.push({
              kind: "attribute",
              tag: e.tagName,
              attrName: n,
              start: loc.startOffset,
              end: loc.endOffset,
              nodeStart: loc.startOffset,
              nodeEnd: loc.endOffset,
              raw: text.slice(loc.startOffset, loc.endOffset),
              value: a.value,
              display: a.value,
              leadingWhitespace: "",
              trailingWhitespace: "",
              preformatted: true,
              hasEntities: false,
              ancestry: frame.path.slice(-6).join(" > "),
              parentId,
              ownerSignature: ownerSignature(e),
              ownerId: attr(e, "id") ?? null,
              hints: [],
              status: m ? localizedBy(pipeMechanism(m[2] as string)) : "UNSUPPORTED",
              reason: m ? "LOCALIZATION_PIPE_BINDING" : "DYNAMIC_ATTRIBUTE_BINDING",
              language: null,
            });
          }
        }
        continue;
      }
      if (n.startsWith("i18n")) continue;
      const tag = e.tagName;
      if (userFacingAttribute(tag, n, (x) => attr(e, x))) {
        pushAttr(e, frame, n, a.value, parentId);
        continue;
      }
      if (custom && !TECHNICAL_ATTRS.has(n) && !n.startsWith("data-") && !n.startsWith("aria-") && /\p{L}/u.test(a.value) && !technicalTokenReason(a.value)) {
        const loc = e.sourceCodeLocation?.attrs?.[n];
        if (loc) {
          occurrences.push({
            kind: "attribute",
            tag,
            attrName: n,
            start: loc.startOffset,
            end: loc.endOffset,
            nodeStart: loc.startOffset,
            nodeEnd: loc.endOffset,
            raw: text.slice(loc.startOffset, loc.endOffset),
            value: a.value,
            display: a.value,
            leadingWhitespace: "",
            trailingWhitespace: "",
            preformatted: true,
            hasEntities: false,
            ancestry: frame.path.slice(-6).join(" > "),
            parentId,
            ownerSignature: ownerSignature(e),
            ownerId: attr(e, "id") ?? null,
            hints: [],
            status: "UNCERTAIN",
            reason: "UNKNOWN_COMPONENT_PROPERTY",
            language: null,
          });
        }
        continue;
      }
      tech(n.startsWith("data-") ? "data-*" : n);
    }
  };

  const walk = (node: Node, frame: Frame, depth: number): void => {
    if (limitExceeded) return;
    nodeCount += 1;
    if (nodeCount > ctx.maxNodes || depth > 400) {
      limitExceeded = true;
      return;
    }
    if (node.nodeName === "#comment") {
      tech("comment");
      return;
    }
    if (node.nodeName === "#text") {
      const t = node as DefaultTreeAdapterTypes.TextNode;
      const loc = t.sourceCodeLocation;
      if (!loc || !/[^\t\n\f\r ]/.test(t.value)) return;
      const parentEl = frame.element;
      if (parentEl && SKIP_CONTENT.has(parentEl.tagName)) {
        tech(`${parentEl.tagName}-content`);
        return;
      }
      const rawNode = text.slice(loc.startOffset, loc.endOffset);
      const lead = /^[\t\n\f\r ]*/.exec(rawNode)?.[0] ?? "";
      const trail = /[\t\n\f\r ]*$/.exec(rawNode.slice(lead.length))?.[0] ?? "";
      const start = loc.startOffset + lead.length;
      const end = loc.endOffset - trail.length;
      const raw = text.slice(start, end);
      // Decoded value = parse5's decoded node value without ASCII-whitespace edges (newlines already normalized by the parser).
      const value = t.value.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, "");
      // Cross-check entity decoding of the exact editable slice; a mismatch (e.g. an entity encoding edge whitespace) fails closed.
      const entityMismatch = raw.includes("&") && decodeFragmentText(raw) !== value;
      const display = frame.pre ? value : collapse(value);
      const cls = entityMismatch ? { status: "UNSUPPORTED" as const, reason: "ENTITY_BOUNDARY_AMBIGUITY", language: null } : classifyText(display, frame);
      // Mixed inline content: text sharing a sentence with inline elements that also carry text.
      const grand = frame.parent?.element ?? null;
      const mixed =
        parentEl !== null &&
        (parentEl.childNodes.some((c) => isElement(c) && c.tagName !== "br" && hasTextContent(c)) || (INLINE.has(parentEl.tagName) && grand !== null && hasDirectText(grand)));
      const status: OccurrenceStatus = cls.status === "CANDIDATE_CONTEXT" && mixed ? "UNSUPPORTED" : cls.status;
      occurrences.push({
        kind: "text",
        tag: parentEl?.tagName ?? "#fragment",
        attrName: null,
        start,
        end,
        nodeStart: loc.startOffset,
        nodeEnd: loc.endOffset,
        raw,
        value,
        display,
        leadingWhitespace: lead,
        trailingWhitespace: trail,
        preformatted: frame.pre,
        hasEntities: raw.includes("&"),
        ancestry: frame.path.slice(-6).join(" > "),
        parentId: frame.parent?.element ? idOf(frame.parent.element) : 0,
        ownerSignature: parentEl ? ownerSignature(parentEl) : "#fragment",
        ownerId: parentEl ? (attr(parentEl, "id") ?? null) : null,
        hints: cls.status === "CANDIDATE_CONTEXT" && looksLikeIdentifier(display) ? ["LOOKS_LIKE_IDENTIFIER"] : [],
        status,
        reason: cls.status === "CANDIDATE_CONTEXT" && mixed ? "MIXED_INLINE_CONTENT" : cls.reason,
        language: cls.language,
      });
      return;
    }
    if (!("childNodes" in node)) return;
    let next = frame;
    if (isElement(node)) {
      const e = node;
      const ownId = attr(e, "id");
      if (ownId !== undefined) idCounts.set(ownId, (idCounts.get(ownId) ?? 0) + 1);
      const tr = attr(e, "translate");
      let marker = frame.marker;
      if (tr !== undefined && tr.toLowerCase() !== "no" && tr.toLowerCase() !== "yes") marker = { status: localizedBy("ngx-translate"), reason: "TRANSLATE_DIRECTIVE_MARKER" };
      else if (hasAttr(e, "i18n")) marker = { status: localizedBy("angular-localize"), reason: "ANGULAR_I18N_MARKER" };
      else if (hasAttr(e, "data-i18n")) marker = { status: localizedBy("i18next"), reason: "DATA_I18N_MARKER" };
      else if (hasAttr(e, "v-t")) marker = { status: localizedBy("vue-i18n"), reason: "VUE_I18N_DIRECTIVE_MARKER" };
      else if (hasAttr(e, "transloco") || hasAttr(e, "*transloco")) marker = { status: localizedBy("transloco"), reason: "TRANSLOCO_MARKER" };
      next = {
        element: e,
        parent: frame,
        path: [...frame.path, elementLabel(e)],
        code: frame.code || CODE_ELEMENTS.has(e.tagName),
        // Inline CSS that preserves whitespace makes it significant (stylesheets are unknown and not evaluated).
        pre: frame.pre || PREFORMATTED.has(e.tagName) || /white-space\s*:\s*(pre|pre-wrap|pre-line|break-spaces)\b/i.test(attr(e, "style") ?? ""),
        translateNo: tr !== undefined && tr.toLowerCase() === "no" ? true : tr?.toLowerCase() === "yes" ? false : frame.translateNo,
        foreign: frame.foreign || e.tagName === "svg" || e.tagName === "math",
        marker,
      };
      visitAttributes(e, next, frame.element ? idOf(frame.element) : 0);
    }
    for (const c of node.childNodes) walk(c, next, depth + 1);
    if (isElement(node) && node.tagName === "template" && "content" in node) walk((node).content, next, depth + 1);
  };

  walk(root, { element: null, parent: null, path: [], code: false, pre: false, translateNo: false, foreign: false, marker: null }, 0);
  // An id is identity evidence only when it is unique in the file.
  for (const o of occurrences) if (o.ownerId !== null && idCounts.get(o.ownerId) !== 1) o.ownerId = null;
  occurrences.sort((a, b) => a.start - b.start || a.end - b.end);
  return { ok: !limitExceeded, occurrences: limitExceeded ? [] : occurrences, parseErrors: [...new Set(errors)].sort(), frameworkSyntax, nodeCount, limitExceeded, technical };
}
