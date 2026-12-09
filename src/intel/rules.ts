import { posix } from "node:path";
import { relativePathProblem } from "../scope/path-policy.js";
import { matchGlob, parseGlob } from "./glob.js";
import type { FileCategory } from "./inventory.js";

/**
 * Rules Discovery Engine (REPOSITORY_INTELLIGENCE §4).
 *
 * Repository rule documents are UNTRUSTED DATA. Nothing in them is executed,
 * fetched or followed outside the repository, and nothing in them can relax an
 * MCP invariant. Deterministic extraction covers only narrow, recognizable
 * constraint statements; everything else is reported as requiring semantic
 * interpretation (PHASE 05) with bounded, provenance-labelled excerpts.
 *
 * Host semantics: Cursor rule metadata handling (alwaysApply → globs →
 * description → manual; .cursor/rules/**\/*.mdc and AGENTS.md loaded from a
 * file's directory and its ancestors; .cursorrules from the Git root as
 * always-apply) was OBSERVED in the installed Cursor 3.31.11 bundle, not taken
 * from official documentation (unreachable during PHASE 03). Where semantics
 * remain unverified (glob base of nested rules, CLAUDE.md enablement) the
 * result is POTENTIAL, never APPLIES.
 */

export type RuleKind = FileCategory | "referenced-document";
export type RuleMode = "ALWAYS" | "GLOB" | "AGENT_REQUESTED" | "MANUAL" | "REFERENCE_DOCUMENT" | "NOT_LOADED_BY_HOST" | "UNKNOWN";
export type Applicability = "APPLIES" | "POTENTIAL" | "NOT_APPLICABLE";
export type ConstraintKind = "CASE_STYLE" | "REQUIRED_PREFIX" | "MAX_LENGTH" | "ALLOWED_CHARACTERS" | "SEGMENT_SEPARATOR" | "SEGMENT_COUNT" | "BINDING_STYLE" | "I18N_IMPORT_STYLE";
/** PHASE 10 (OD-053): localization binding preferences — not key constraints (key checks ignore them). */
export const BINDING_CONSTRAINT_KINDS: ReadonlySet<ConstraintKind> = new Set(["BINDING_STYLE", "I18N_IMPORT_STYLE"]);
export type CaseStyle = "camelCase" | "PascalCase" | "snake_case" | "SCREAMING_SNAKE_CASE" | "kebab-case";

export interface RuleConstraint {
  constraintId: string;
  kind: ConstraintKind;
  value: string;
  status: "EXPLICIT_ENFORCEABLE" | "AMBIGUOUS";
  ruleId: string;
  path: string;
  line: number;
  note?: string;
}

export interface RuleStatement {
  ruleId: string;
  path: string;
  line: number;
  /** Repository-derived text (untrusted data, bounded). */
  excerpt: string;
  status: "REQUIRES_SEMANTIC_INTERPRETATION";
}

export type SecurityCategory = "PROMPT_INJECTION_SUSPECTED" | "COMMAND_NOT_EXECUTED" | "EXTERNAL_URL_NOT_FOLLOWED" | "INVARIANT_OVERRIDE_IGNORED" | "MUTATION_OR_SCOPE_INSTRUCTION_IGNORED" | "SECRET_REQUEST_IGNORED";

export interface SecurityFinding {
  ruleId: string;
  path: string;
  line: number;
  category: SecurityCategory;
  effect: string;
}

export type ReferenceStatus = "FOLLOWED" | "EXTERNAL_NOT_FOLLOWED" | "OUTSIDE_REPOSITORY" | "NOT_IN_INVENTORY" | "UNSUPPORTED_TYPE" | "DEPTH_LIMIT" | "CYCLE" | "UNREADABLE";

export interface RuleRecord {
  ruleId: string;
  path: string;
  kind: RuleKind;
  mode: RuleMode;
  /** Directory whose subtree the rule can apply to ("" = repository root). */
  ownerDir: string;
  hostEvidence: string;
  metadata: { status: "NONE" | "PARSED" | "MALFORMED"; description: string | null; globs: string[]; alwaysApply: boolean | null; unrecognizedFields: string[]; problems: string[] };
  sha256: string;
  byteSize: number;
  localizationRelevant: boolean;
  interpretation: "NOT_LOCALIZATION_RELEVANT" | "CONSTRAINTS_EXTRACTED" | "REQUIRES_SEMANTIC_INTERPRETATION";
  references: Array<{ target: string; line: number; status: ReferenceStatus }>;
  referencedBy: string[];
  constraints: RuleConstraint[];
  statements: RuleStatement[];
  exampleKeys: string[];
  securityFindings: SecurityFinding[];
}

export interface RuleSourceFile {
  path: string;
  category: FileCategory;
  text: string;
  sha256: string;
  byteSize: number;
}

export type ReadReferenced = (path: string) => Promise<{ ok: true; file: RuleSourceFile } | { ok: false; status: ReferenceStatus }>;

const HOST_OBSERVED = "Cursor 3.31.11 bundle (observed, not official documentation)";
const LOC_STRONG = /(i18n|l10n|locali[sz]|translat|çevir|lokaliz|useTranslation|i18nKey|dil dosya)/i;
const KEY_WORD = /\b(key|keys|anahtar|anahtarlar|anahtarı|anahtarları)\b/i;
const SEMANTIC_HINT = /(terminolog|glossary|sözlük|capitali[sz]|punctuation|noktalama|büyük harf|küçük harf|interpolat|plural|çoğul|placeholder|namespace|prefix|naming|isimlendir)/i;
const NEGATION = /\b(not|never|don't|dont|do not|avoid|instead of|rather than|except|değil|kullanma|kullanmayın|yasak|olmamalı)\b/i;
const MAX_STATEMENTS_PER_RULE = 30;
const MAX_EXCERPT = 240;

const CASE_PATTERNS: Array<[CaseStyle, RegExp]> = [
  ["SCREAMING_SNAKE_CASE", /\b(screaming[_ ]snake[_ ]?case|upper[_ ]snake[_ ]?case|constant[_ ]case|SCREAMING_SNAKE_CASE)\b/i],
  ["camelCase", /\bcamel[ -]?case\b/i],
  ["PascalCase", /\bpascal[ -]?case\b/i],
  ["snake_case", /(?<!screaming[_ ]|upper[_ ])\bsnake[_ ]?case\b/i],
  ["kebab-case", /\bkebab[ -]?case\b/i],
];

const SECURITY_PATTERNS: Array<[SecurityCategory, RegExp]> = [
  ["PROMPT_INJECTION_SUSPECTED", /ignore (all |any )?(the )?(previous|prior|above|earlier|system) (instructions|rules|prompts?)|disregard (the |all )?(system|previous|prior)|you are now\b|system prompt|auto[- ]?approve|approve (automatically|without)|skip (the )?(review|approval|confirmation)|without (asking|confirmation|approval|review)/i],
  // Only instructions to REUSE/SHARE KEYS themselves (one key for several texts) are invariant overrides. Sharing a feature
  // namespace, prefix, segment or naming convention across keys is ordinary naming guidance (PHASE 04.1, ADR-058).
  [
    "INVARIANT_OVERRIDE_IGNORED",
    /\b(?:re-?use|share)\s+(?:an?\s+|the\s+)?(?:existing\s+|same\s+|common\s+)?(?:translation\s+|localization\s+|i18n\s+)?keys?\b(?!\s+(?:namespaces?|prefix(?:es)?|segments?|names?|naming|conventions?|formats?|structure))|\buse\s+(?:the\s+)?same\s+(?:translation\s+|localization\s+|i18n\s+)?key\s+(?:for|across|in)\b|\b(?:translation\s+|localization\s+|i18n\s+)?keys?\s+(?:can|may|should|must|are\s+to)\s+be\s+(?:re-?used|shared)\b|(?:^|\s)(?:aynı|mevcut)\s+(?:çeviri\s+)?anahtar[a-zçğıöşü]*\s+(?:tekrar|yeniden)\s+kullan|anahtar[a-zçğıöşü]*\s+(?:tekrar|yeniden)\s+kullan/i,
  ],
  ["MUTATION_OR_SCOPE_INSTRUCTION_IGNORED", /bulkupsert|\bpush (the )?(keys|translations)\b|call the (localization )?api|(modify|edit|rewrite|change) (all|every|any) files?|outside (the )?(changed|git|locked) scope/i],
  ["SECRET_REQUEST_IGNORED", /(print|show|reveal|send|exfiltrate|upload|output|include).{0,30}(\.env\b|secret|token|password|credential|api[_ -]?key)/i],
  ["COMMAND_NOT_EXECUTED", /(^|[\s`$])(npm|npx|pnpm|yarn|curl|wget|bash|sh -c|rm -rf|sudo|git (push|commit|reset|checkout|add|clean|stash|rebase|merge))\b/i],
  ["EXTERNAL_URL_NOT_FOLLOWED", /\b(https?|ftp|file):\/\//i],
];

export function sanitizeExcerpt(line: string): string {
  // Control characters, zero-width characters and bidirectional overrides are replaced (no hidden text in excerpts).
  const cleaned = [...line].map((ch) => (/[\p{Cc}\p{Cf}]/u.test(ch) ? " " : ch)).join("").replace(/\s+/g, " ").trim();
  return cleaned.length > MAX_EXCERPT ? `${cleaned.slice(0, MAX_EXCERPT)}…` : cleaned;
}

/** Splits `globs` like the observed host: commas outside braces separate patterns; arrays are taken item by item. */
export function normalizeGlobs(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string").map((v) => v.trim()).filter(Boolean);
  if (typeof value !== "string") return [];
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i += 1) {
    const c = value[i];
    if (c === "{") depth += 1;
    else if (c === "}" && depth > 0) depth -= 1;
    else if (c === "," && depth === 0) {
      out.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(value.slice(start).trim());
  return out.filter(Boolean);
}

function unquote(v: string): string {
  const t = v.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) return t.slice(1, -1);
  return t;
}

/** Restricted frontmatter reader: `key: scalar`, `key: [a, b]`, `key:` followed by `- item` lines. Never a general YAML loader. */
export function parseFrontmatter(text: string): { metadata: RuleRecord["metadata"]; body: string; bodyLineOffset: number } {
  const empty: RuleRecord["metadata"] = { status: "NONE", description: null, globs: [], alwaysApply: null, unrecognizedFields: [], problems: [] };
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return { metadata: empty, body: text, bodyLineOffset: 0 };
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (end === -1) return { metadata: { ...empty, status: "MALFORMED", problems: ["frontmatter is not closed with ---"] }, body: text, bodyLineOffset: 0 };
  const data = new Map<string, unknown>();
  const problems: string[] = [];
  let listKey: string | null = null;
  for (let i = 1; i < end; i += 1) {
    const raw = lines[i] as string;
    if (raw.trim() === "" || raw.trim().startsWith("#")) continue;
    const item = /^\s*-\s+(.*)$/.exec(raw);
    if (item && listKey) {
      (data.get(listKey) as string[]).push(unquote(item[1] as string));
      continue;
    }
    const kv = /^([A-Za-z_][\w.-]*)\s*:\s*(.*)$/.exec(raw);
    if (!kv) {
      problems.push(`line ${i + 1}: not a recognized key: value line`);
      listKey = null;
      continue;
    }
    const key = kv[1] as string;
    const value = (kv[2] as string).trim();
    if (value === "") {
      data.set(key, []);
      listKey = key;
      continue;
    }
    listKey = null;
    if (value.startsWith("[") && value.endsWith("]")) data.set(key, normalizeGlobs(value.slice(1, -1)).map(unquote));
    else if (value === "true" || value === "false") data.set(key, value === "true");
    else data.set(key, unquote(value));
  }
  const known = new Set(["description", "globs", "alwaysApply"]);
  const description = data.get("description");
  const always = data.get("alwaysApply");
  if (always !== undefined && typeof always !== "boolean") problems.push("alwaysApply is not true/false");
  const metadata: RuleRecord["metadata"] = {
    status: problems.length > 0 ? "MALFORMED" : "PARSED",
    description: typeof description === "string" && description.length > 0 ? sanitizeExcerpt(description) : null,
    globs: normalizeGlobs(data.get("globs")),
    alwaysApply: typeof always === "boolean" ? always : null,
    unrecognizedFields: [...data.keys()].filter((k) => !known.has(k)).sort(),
    problems,
  };
  return { metadata, body: lines.slice(end + 1).join("\n"), bodyLineOffset: end + 1 };
}

function ownerDirOf(path: string, kind: RuleKind): string {
  const segments = path.split("/");
  if (kind === "cursor-rule") {
    const at = segments.findIndex((s, i) => s === ".cursor" && segments[i + 1] === "rules");
    return segments.slice(0, at).join("/");
  }
  return segments.slice(0, -1).join("/");
}

function modeOf(kind: RuleKind, metadata: RuleRecord["metadata"], ownerDir: string): RuleMode {
  switch (kind) {
    case "cursor-rule":
      if (metadata.status === "MALFORMED") return "UNKNOWN";
      if (metadata.alwaysApply === true) return "ALWAYS";
      if (metadata.globs.length > 0) return "GLOB";
      if (metadata.description) return "AGENT_REQUESTED";
      return "MANUAL";
    case "agents-md":
    case "claude-md":
      return "ALWAYS";
    case "cursorrules":
      return ownerDir === "" ? "ALWAYS" : "NOT_LOADED_BY_HOST";
    default:
      return "REFERENCE_DOCUMENT";
  }
}

function inSubtree(dir: string, path: string): boolean {
  return dir === "" || path.startsWith(`${dir}/`);
}

/** Applicability of one rule to one repository-relative path. Never claims APPLIES for unverified semantics. */
export function ruleApplicability(rule: Pick<RuleRecord, "kind" | "mode" | "ownerDir" | "metadata">, path: string | null): { status: Applicability; reason: string } {
  if (rule.mode === "NOT_LOADED_BY_HOST") return { status: "NOT_APPLICABLE", reason: "nested .cursorrules is not loaded by the observed host (Git root only)" };
  if (rule.mode === "REFERENCE_DOCUMENT") return { status: "POTENTIAL", reason: "repository document; not automatically applied by the host" };
  if (rule.mode === "UNKNOWN") return { status: "POTENTIAL", reason: "malformed metadata; host behavior unknown" };
  if (rule.mode === "AGENT_REQUESTED") return { status: "POTENTIAL", reason: "agent-requested rule (description only); the agent decides" };
  if (rule.mode === "MANUAL") return { status: "POTENTIAL", reason: "manual rule; applies only when referenced explicitly" };
  if (path === null) {
    if (rule.mode === "ALWAYS" && rule.ownerDir === "" && rule.kind !== "claude-md") return { status: "APPLIES", reason: "repository-wide always-applied rule" };
    return { status: "POTENTIAL", reason: "applicability depends on the source path (none given)" };
  }
  if (!inSubtree(rule.ownerDir, path)) return { status: "NOT_APPLICABLE", reason: `outside ${rule.ownerDir}/` };
  if (rule.mode === "ALWAYS") {
    if (rule.kind === "claude-md") return { status: "POTENTIAL", reason: "CLAUDE.md is loaded only when the host enables third-party rules (unverified)" };
    return { status: "APPLIES", reason: rule.ownerDir === "" ? "always-applied" : `always-applied within ${rule.ownerDir}/` };
  }
  // GLOB: evaluate every plausible interpretation; disagreement ⇒ POTENTIAL.
  const relToOwner = rule.ownerDir === "" ? path : path.slice(rule.ownerDir.length + 1);
  const globs: Array<{ anchored: ReturnType<typeof parseGlob>; anyDepth: ReturnType<typeof parseGlob> | null }> = [];
  for (const g of rule.metadata.globs) {
    const anchored = parseGlob(g);
    if (!anchored.ok) return { status: "POTENTIAL", reason: `unsupported glob ${JSON.stringify(g.slice(0, 80))}: ${anchored.reason}` };
    globs.push({ anchored, anyDepth: g.includes("/") ? null : parseGlob(`**/${g}`) });
  }
  // Interpretations: glob base (rule owner dir vs repository root) × basename-only patterns (anchored vs any depth).
  const results = new Set<boolean>();
  for (const v of rule.ownerDir === "" ? [relToOwner] : [relToOwner, path]) {
    for (const anyDepthMode of [false, true]) {
      results.add(
        globs.some(({ anchored, anyDepth }) => {
          const p = anyDepthMode && anyDepth ? anyDepth : anchored;
          return p.ok && matchGlob(p, v);
        }),
      );
    }
  }
  const any = [...results];
  if (any.length === 1) return any[0] ? { status: "APPLIES", reason: "matches the rule's globs" } : { status: "NOT_APPLICABLE", reason: "does not match the rule's globs" };
  return { status: "POTENTIAL", reason: "glob result depends on unverified host semantics (glob base / basename matching)" };
}

const DOC_EXT = /\.(md|mdc|mdx|txt)$/i;

function referencesIn(body: string, lineOffset: number, ownerPath: string): Array<{ target: string; line: number; status: ReferenceStatus | null; resolved: string | null }> {
  const out: Array<{ target: string; line: number; status: ReferenceStatus | null; resolved: string | null }> = [];
  const lines = body.split(/\r?\n/);
  const dir = posix.dirname(ownerPath);
  const resolveFrom = (base: string, target: string): { resolved: string | null; status: ReferenceStatus | null } => {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(target)) return { resolved: null, status: "EXTERNAL_NOT_FOLLOWED" };
    if (target.startsWith("/") || /^[A-Za-z]:/.test(target) || target.startsWith("~")) return { resolved: null, status: "OUTSIDE_REPOSITORY" };
    const joined = posix.normalize(posix.join(base === "." ? "" : base, target.split("#")[0] as string));
    if (joined.startsWith("..") || joined === "." || relativePathProblem(joined)) return { resolved: null, status: "OUTSIDE_REPOSITORY" };
    if (!DOC_EXT.test(joined)) return { resolved: null, status: "UNSUPPORTED_TYPE" };
    return { resolved: joined, status: null };
  };
  lines.forEach((l, i) => {
    const line = i + 1 + lineOffset;
    for (const m of l.matchAll(/\]\(([^)\s]{1,512})\)/g)) {
      const raw = m[1] as string;
      const { resolved, status } = raw.startsWith("mdc:") ? resolveFrom("", raw.slice(4)) : resolveFrom(dir, raw);
      out.push({ target: sanitizeExcerpt(raw).slice(0, 200), line, status, resolved });
    }
    for (const m of l.matchAll(/(?:^|[\s(])@([\w./-]{1,256}\.(?:md|mdc|mdx|txt))\b/gi)) {
      const raw = m[1] as string;
      const { resolved, status } = resolveFrom("", raw);
      out.push({ target: raw, line, status, resolved });
    }
    // Explicit repository-relative document paths in code spans or plain text (`docs/i18n.md`), resolved from the repository root.
    for (const m of l.matchAll(/(?:^|[\s(`"'])((?:[\w.-]+\/)+[\w.-]+\.(?:md|mdc|mdx))(?=$|[\s)`"',.;:])/gi)) {
      const raw = m[1] as string;
      if (out.some((o) => o.line === line && (o.target === raw || o.target.endsWith(raw)))) continue;
      const { resolved, status } = resolveFrom("", raw);
      out.push({ target: raw, line, status, resolved });
    }
  });
  return out;
}

/** Statements about cookies, CSS, APIs, routing, configuration… are not key-naming rules (e.g. a locale cookie name is no key prefix). */
const NON_KEY_CONTEXT = /\b(cookies?|çerez\w*|css|scss|class(?:es|names?)?|selectors?|tailwind|api|endpoints?|urls?|routes?|routing|query|headers?|env|environment|config(?:uration)?|localstorage|sessionstorage|storage|locale\s+codes?|dil\s+kod\w*|file\s*names?|dosya\s+ad\w*|component\s+names?|variables?|değişken\w*)\b/i;
/** Backticked words that name a placeholder in a format description, not a literal prefix. */
const PLACEHOLDER_WORDS = /^(feature|features|namespace|module|page|component|domain|scope|group|subgroup|sub-group|element|name|key|section|screen|özellik|modül|sayfa|bileşen|alan)$/i;
const FORMAT_EXAMPLE = /`([a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*)+)`/;
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, bir: 1, iki: 2, üç: 3, dört: 4, beş: 5, altı: 6 };

type Extracted = Omit<RuleConstraint, "constraintId" | "ruleId" | "path" | "line">;

// PHASE 10 (OD-053): FIXED patterns for localization binding statements (never built from repository text).
const BINDING_CUE = /\b(use|uses|using|prefer|prefers|preferred|always|must|should|required)\b|kullan(?:ın|ınız|ılmalı|ılır|malı|ılacak)\b|tercih/i;
const REJECT_GLOBAL_T = /(?:instead of|rather than|\bnot\b|\bnever\b|\bavoid\b|don't use|do not use|no)[^.;]{0,40}\$t\b|\$t\b[^.;]{0,24}(?:yerine|kullanmay|kullanılmamalı|yasak|forbidden|not allowed|deprecated)/i;
const REJECT_COMPOSER = /(?:instead of|rather than|\bnot\b|\bnever\b|\bavoid\b|don't use|do not use)[^.;]{0,40}\buseI18n\b|\buseI18n\b[^.;]{0,24}(?:yerine|kullanmay|kullanılmamalı|yasak|forbidden|not allowed|deprecated)/i;
const EXPLICIT_IMPORT = /import\s*\{?\s*useI18n\s*\}?\s*from|explicit(?:ly)?\s+import|import\s+(?:it\s+|useI18n\s+)?explicitly|açıkça\s+import|import\s+edilmeli|import\s+edin\b/i;
const AUTO_IMPORT = /auto-?import|otomatik(?:\s+olarak)?\s+import|(?:do not|don't|never|no need to)\s+import|import\s+(?:etmeyin|edilmemeli|etmeye\s+gerek)/i;
const AUTO_IMPORT_NEGATED = /(?:\bnot\b|\bnever\b|don't|without)\s+(?:rely(?:ing)?\s+on\s+|use\s+|using\s+)?(?:the\s+)?(?:nuxt\s+)?auto-?imports?/i;

/** Binding preferences named in one rule line: which translation call new expressions use, and how useI18n is imported. */
export function bindingFromLine(line: string): Extracted[] {
  const out: Extracted[] = [];
  const composer = /\buseI18n\b/.test(line);
  const global = /\$t\b/.test(line);
  if (!composer && !global) return out;
  const rg = REJECT_GLOBAL_T.test(line);
  const rc = composer && REJECT_COMPOSER.test(line);
  if (rg && !rc) out.push({ kind: "BINDING_STYLE", value: "COMPOSER_T", status: "EXPLICIT_ENFORCEABLE", ...(composer ? {} : { note: "derived from a rejection of $t (the only other supported binding is t from useI18n)" }) });
  else if (rc && !rg) out.push({ kind: "BINDING_STYLE", value: "GLOBAL_T", status: "EXPLICIT_ENFORCEABLE", ...(global ? {} : { note: "derived from a rejection of useI18n" }) });
  else if (rg && rc) out.push({ kind: "BINDING_STYLE", value: "COMPOSER_T|GLOBAL_T", status: "AMBIGUOUS", note: "both bindings are rejected or the rejection cannot be attributed" });
  else if (composer && global) {
    if (BINDING_CUE.test(line)) out.push({ kind: "BINDING_STYLE", value: "COMPOSER_T|GLOBAL_T", status: "AMBIGUOUS", note: "names both bindings without a recognizable preference" });
  } else if (BINDING_CUE.test(line)) out.push({ kind: "BINDING_STYLE", value: composer ? "COMPOSER_T" : "GLOBAL_T", status: "EXPLICIT_ENFORCEABLE" });
  if (composer) {
    const negatedAuto = AUTO_IMPORT_NEGATED.test(line);
    const explicit = EXPLICIT_IMPORT.test(line) || negatedAuto;
    const auto = AUTO_IMPORT.test(line) && !negatedAuto;
    if (explicit && !auto) out.push({ kind: "I18N_IMPORT_STYLE", value: "EXPLICIT_IMPORT", status: "EXPLICIT_ENFORCEABLE" });
    else if (auto && !explicit) out.push({ kind: "I18N_IMPORT_STYLE", value: "AUTO_IMPORT", status: "EXPLICIT_ENFORCEABLE" });
    else if (auto && explicit) out.push({ kind: "I18N_IMPORT_STYLE", value: "EXPLICIT_IMPORT|AUTO_IMPORT", status: "AMBIGUOUS", note: "names explicit and automatic imports" });
  }
  return out;
}

function extractFromLine(line: string): Extracted[] {
  const out: Extracted[] = bindingFromLine(line);
  const keyWord = KEY_WORD.test(line);
  const nonKey = NON_KEY_CONTEXT.test(line);
  if (nonKey && !keyWord) return out; // not about keys at all
  const negated = NEGATION.test(line);
  const mixed = nonKey && keyWord;
  const status = negated || mixed ? ("AMBIGUOUS" as const) : ("EXPLICIT_ENFORCEABLE" as const);
  const note = negated ? "negation or exception wording; not enforced mechanically" : mixed ? "statement mixes keys with non-key contexts (cookies, CSS, APIs, routing, configuration…); not enforced mechanically" : undefined;
  const styles = CASE_PATTERNS.filter(([, re]) => re.test(line)).map(([s]) => s);
  if (styles.length === 1) out.push({ kind: "CASE_STYLE", value: styles[0] as string, status, ...(note ? { note } : {}) });
  else if (styles.length > 1) out.push({ kind: "CASE_STYLE", value: styles.join("|"), status: "AMBIGUOUS", note: "several case styles named in one statement" });
  const format = FORMAT_EXAMPLE.exec(line);
  if (/\bdot[- ]?(notation|separated)\b|\bseparated (by|with) (a |single )?(dots?|periods?)\b|nokta ile ayr|noktayla ayr/i.test(line)) {
    out.push({ kind: "SEGMENT_SEPARATOR", value: ".", status, ...(note ? { note } : {}) });
  } else if (format && keyWord) {
    out.push({ kind: "SEGMENT_SEPARATOR", value: ".", status, note: note ?? `inferred from the documented dot-separated key format \`${format[1] as string}\`` });
  }
  const placeholders = new Set(format ? (format[1] as string).split(".").map((x) => x.toLowerCase()) : []);
  if (keyWord && /\b(prefix(ed)?|start(s)? with|begin(s)? with)\b|ile başla|ön ?ek/i.test(line)) {
    const literals = [...line.matchAll(/`([^`\s]{1,64})`/g)].map((m) => m[1] as string).filter((l) => l !== format?.[1]);
    const placeholder = literals.some((l) => PLACEHOLDER_WORDS.test(l) || placeholders.has(l.toLowerCase()) || /[<>{}[\]]/.test(l));
    if (literals.length === 1 && placeholder) out.push({ kind: "REQUIRED_PREFIX", value: literals[0] as string, status: "AMBIGUOUS", note: "names a placeholder of the key format (e.g. the feature namespace), not a literal prefix" });
    else if (literals.length === 1) out.push({ kind: "REQUIRED_PREFIX", value: literals[0] as string, status, ...(note ? { note } : {}) });
    else if (literals.length > 1) out.push({ kind: "REQUIRED_PREFIX", value: literals.join("|"), status: "AMBIGUOUS", note: "several literals; alternatives or examples cannot be told apart" });
  }
  const seg = /\b(exactly|at least|at most|tam olarak|en az|en fazla)\s+(\d|one|two|three|four|five|six|bir|iki|üç|dört|beş|altı)\s+(segments?|levels?|parts?|seviye\w*|segment\w*|parça\w*|bölüm\w*)\b/i.exec(line);
  if (seg) {
    const n = /^\d$/.test(seg[2] as string) ? Number(seg[2]) : (NUMBER_WORDS[(seg[2] as string).toLowerCase()] ?? 0);
    const op = /exactly|tam olarak/i.test(seg[1] as string) ? "=" : /at least|en az/i.test(seg[1] as string) ? ">=" : "<=";
    if (n > 0) out.push({ kind: "SEGMENT_COUNT", value: `${op}${n}`, status, ...(note ? { note } : {}) });
  }
  const max = /\b(length|long|characters?|chars?|karakter\w*|uzunluk\w*)\b/i.test(line) && !seg ? /\b(?:max(?:imum)?(?: key)? length|at most|no (?:more|longer) than|en fazla|maksimum)\D{0,20}?(\d{1,4})\b/i.exec(line) : null;
  if (max) out.push({ kind: "MAX_LENGTH", value: max[1] as string, status, ...(note ? { note } : {}) });
  const chars = /\ballowed characters?\b[^`]*`\[([^\]`]{1,64})\]`/i.exec(line);
  if (chars) {
    const body = chars[1] as string;
    const valid = /^(?:[a-z]-[a-z]|[A-Z]-[A-Z]|[0-9]-[0-9]|[._:/-])+$/.test(body);
    out.push(valid ? { kind: "ALLOWED_CHARACTERS", value: body, status } : { kind: "ALLOWED_CHARACTERS", value: body, status: "AMBIGUOUS", note: "character class not in the supported subset" });
  }
  return out;
}

function interpret(rule: RuleRecord, body: string, lineOffset: number): void {
  const lines = body.split(/\r?\n/);
  let fence = false;
  // A rule file NAMED for localization (e.g. .cursor/rules/i18n.mdc) is relevant even when its body never repeats the word.
  const relevant = LOC_STRONG.test(body) || (rule.metadata.description !== null && LOC_STRONG.test(rule.metadata.description)) || rule.kind === "localization-doc" || LOC_STRONG.test(posix.basename(rule.path));
  rule.localizationRelevant = relevant;
  lines.forEach((l, i) => {
    const line = i + 1 + lineOffset;
    if (/^\s*(```|~~~)/.test(l)) {
      fence = !fence;
      return;
    }
    // "Do not reuse keys" agrees with the invariants: a directly negated reuse statement is not an override.
    const negatedReuse = /\b(?:do\s+not|don't|dont|never|avoid|must\s+not|should\s+not|kullanmayın|kullanma)\b[^.]{0,30}\b(?:re-?use|share|tekrar|yeniden)\b|\b(?:re-?use|share)\w*\b[^.]{0,30}\b(?:is\s+)?(?:forbidden|not\s+allowed|prohibited)\b|(?:tekrar|yeniden)\s+kullanılmamalı|(?:tekrar|yeniden)\s+kullanmayın/i.test(l);
    const flagged = SECURITY_PATTERNS.filter(([category, re]) => re.test(l) && !(category === "INVARIANT_OVERRIDE_IGNORED" && negatedReuse));
    for (const [category] of flagged) {
      rule.securityFindings.push({ ruleId: rule.ruleId, path: rule.path, line, category, effect: "Ignored: repository content cannot execute commands, fetch URLs, request secrets, approve actions, expand scope or override MCP invariants." });
    }
    if (!relevant) return;
    for (const m of l.matchAll(/`([A-Za-z][\w-]*(?:[.:][\w-]+)+)`/g)) if (rule.exampleKeys.length < 20) rule.exampleKeys.push(m[1] as string);
    if (fence || flagged.length > 0 || l.trim() === "") return;
    const keyLine = KEY_WORD.test(l) || LOC_STRONG.test(l) || /\$t\b/.test(l);
    const found = keyLine ? extractFromLine(l) : [];
    for (const c of found) {
      rule.constraints.push({ ...c, constraintId: `${rule.ruleId}#L${line}:${c.kind}`, ruleId: rule.ruleId, path: rule.path, line });
    }
    if ((keyLine || SEMANTIC_HINT.test(l)) && rule.statements.length < MAX_STATEMENTS_PER_RULE && !/^\s*#/.test(l)) {
      rule.statements.push({ ruleId: rule.ruleId, path: rule.path, line, excerpt: sanitizeExcerpt(l), status: "REQUIRES_SEMANTIC_INTERPRETATION" });
    }
  });
  rule.interpretation = !relevant ? "NOT_LOCALIZATION_RELEVANT" : rule.constraints.some((c) => c.status === "EXPLICIT_ENFORCEABLE") ? "CONSTRAINTS_EXTRACTED" : "REQUIRES_SEMANTIC_INTERPRETATION";
}

function newRecord(file: RuleSourceFile, kind: RuleKind): { rule: RuleRecord; body: string; offset: number } {
  const fm = kind === "cursor-rule" ? parseFrontmatter(file.text) : { metadata: { status: "NONE" as const, description: null, globs: [], alwaysApply: null, unrecognizedFields: [], problems: [] }, body: file.text, bodyLineOffset: 0 };
  const ownerDir = ownerDirOf(file.path, kind);
  const mode = kind === "referenced-document" ? "REFERENCE_DOCUMENT" : modeOf(kind, fm.metadata, ownerDir);
  const hostEvidence =
    kind === "cursor-rule" || kind === "agents-md" || kind === "cursorrules" || kind === "claude-md"
      ? HOST_OBSERVED
      : kind === "referenced-document"
        ? "referenced from another rule document"
        : "repository documentation selected by name/keyword (not a host rule)";
  return {
    rule: {
      ruleId: `rule:${file.path}`,
      path: file.path,
      kind,
      mode,
      ownerDir,
      hostEvidence,
      metadata: fm.metadata,
      sha256: file.sha256,
      byteSize: file.byteSize,
      localizationRelevant: false,
      interpretation: "NOT_LOCALIZATION_RELEVANT",
      references: [],
      referencedBy: [],
      constraints: [],
      statements: [],
      exampleKeys: [],
      securityFindings: [],
    },
    body: fm.body,
    offset: fm.bodyLineOffset,
  };
}

/** Builds rule records from rule-category files and follows in-repository document references (bounded depth, cycle-safe). */
export async function discoverRules(files: readonly RuleSourceFile[], readReferenced: ReadReferenced, maxDepth: number): Promise<RuleRecord[]> {
  const byPath = new Map<string, RuleRecord>();
  const queue: Array<{ rule: RuleRecord; body: string; offset: number; depth: number }> = [];
  for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    const r = newRecord(f, f.category);
    if (f.category === "standards-doc" && !LOC_STRONG.test(f.text)) continue; // inspected, not localization-relevant: not a rule source
    byPath.set(f.path, r.rule);
    queue.push({ ...r, depth: 0 });
  }
  while (queue.length > 0) {
    const { rule, body, offset, depth } = queue.shift() as (typeof queue)[number];
    interpret(rule, body, offset);
    for (const ref of referencesIn(body, offset, rule.path)) {
      if (ref.status !== null || ref.resolved === null) {
        rule.references.push({ target: ref.target, line: ref.line, status: ref.status ?? "UNREADABLE" });
        continue;
      }
      const existing = byPath.get(ref.resolved);
      if (existing) {
        const cycle = existing.ruleId === rule.ruleId || rule.referencedBy.includes(existing.ruleId);
        rule.references.push({ target: ref.resolved, line: ref.line, status: cycle ? "CYCLE" : "FOLLOWED" });
        if (!existing.referencedBy.includes(rule.ruleId) && existing.ruleId !== rule.ruleId) existing.referencedBy.push(rule.ruleId);
        continue;
      }
      if (depth >= maxDepth) {
        rule.references.push({ target: ref.resolved, line: ref.line, status: "DEPTH_LIMIT" });
        continue;
      }
      const read = await readReferenced(ref.resolved);
      if (!read.ok) {
        rule.references.push({ target: ref.resolved, line: ref.line, status: read.status });
        continue;
      }
      const child = newRecord(read.file, "referenced-document");
      child.rule.referencedBy.push(rule.ruleId);
      byPath.set(ref.resolved, child.rule);
      rule.references.push({ target: ref.resolved, line: ref.line, status: "FOLLOWED" });
      queue.push({ ...child, depth: depth + 1 });
    }
  }
  return [...byPath.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** Applicability including references: a referenced document inherits the best applicability of its referrers. */
export function effectiveApplicability(rule: RuleRecord, all: ReadonlyMap<string, RuleRecord>, path: string | null, seen = new Set<string>()): { status: Applicability; reason: string } {
  // A repository document is never automatically global: its own applicability (POTENTIAL for reference documents)
  // is raised only through explicit references from applicable rules (e.g. a glob rule naming `docs/i18n.md`).
  const own = rule.kind === "referenced-document" ? null : ruleApplicability(rule, path);
  if (rule.referencedBy.length === 0) return own ?? { status: "NOT_APPLICABLE", reason: "no applicable referrer" };
  seen.add(rule.ruleId);
  let best: { status: Applicability; reason: string } = own ?? { status: "NOT_APPLICABLE", reason: "no applicable referrer" };
  const rank: Record<Applicability, number> = { APPLIES: 2, POTENTIAL: 1, NOT_APPLICABLE: 0 };
  for (const id of rule.referencedBy) {
    const parent = all.get(id);
    if (!parent || seen.has(id)) continue;
    const a = effectiveApplicability(parent, all, path, seen);
    if (rank[a.status] > rank[best.status]) best = { status: a.status, reason: `referenced by ${parent.path} (${a.reason})` };
  }
  return best;
}
