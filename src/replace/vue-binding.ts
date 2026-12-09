import type * as TS from "typescript";
import type { TemplateChildNode } from "@vue/compiler-dom";
import { declaredTemplateNames, directives, expressionAst, NODE, VUE_I18N_GLOBAL_FUNCTIONS, walkBabel, type BabelNode, type ElementNode, type ParsedSfc } from "../vue/sfc.js";
import { NO_BINDING_RULES, type BindingRulePolicy } from "./binding-rules.js";

/**
 * Localization binding resolution for Vue SFC replacement (PHASE 08, REPLACEMENT_POLICY §5).
 *
 * Decides which translation function an eligible template occurrence may call, using only static data:
 * the TypeScript parser over the `<script setup>` block (never executed) and the Vue template syntax tree.
 *
 * Order: (1) an existing top-level `const { t } = useI18n()` / `const { t: alias } = useI18n()` in `<script setup>`
 * whose `useI18n` is provably vue-i18n (explicit import from vue-i18n / #imports / #i18n, or the Nuxt auto-import
 * established by the repository profile with no local binding of that name); (2) the global `$t` when the template
 * already uses it; (3) a minimal addition (`const { t } = useI18n()`, plus `import { useI18n } from 'vue-i18n'` when
 * no auto-import is established) inside the existing `<script setup>` block — the GIT_SCOPE_POLICY §8.4 exception —
 * only when no identifier conflict exists. Anything else is blocked with a diagnostic; nothing is guessed.
 *
 * PHASE 10 (OD-053): applicable repository rules (BINDING_STYLE, I18N_IMPORT_STYLE — see binding-rules.ts) refine this
 * order without ever weakening it: a COMPOSER_T rule prefers the existing composer, else a minimal §8.4 addition (existing
 * `$t` expressions are left unchanged); a GLOBAL_T rule uses `$t` only where the template already proves it is available
 * and otherwise BLOCKS (never adds a composer against the rule, never assumes `$t`); EXPLICIT_IMPORT adds an explicit
 * import even under the Nuxt auto-import (`#imports`); AUTO_IMPORT without established auto-import evidence BLOCKS.
 * Conflicting applicable rules, and unresolved (ambiguous / POTENTIAL) rules contradicting the result, BLOCK.
 */

export type BindingSource = "EXISTING_COMPOSER" | "EXISTING_GLOBAL_T" | "ADDED_COMPOSER";

export interface BindingInsertion {
  kind: "IMPORT_ADDITION" | "BINDING_ADDITION";
  /** Zero-length insertion point (UTF-16 offset into the decoded text, at a line start). */
  offset: number;
  text: string;
}

export type BindingResolution =
  | { ok: true; name: string; source: BindingSource; insertions: BindingInsertion[]; detail: string }
  | { ok: false; reason: string; detail: string; requiredEdit: string | null };

const VUE_I18N_MODULES = new Set(["vue-i18n", "#imports", "#i18n"]);

interface ScriptFacts {
  composerT: string | null;
  composerWithoutT: boolean;
  composerObject: boolean;
  useI18nLocal: string | null;
  useI18nDeclaredOtherwise: boolean;
  vueI18nImportWithoutUseI18n: boolean;
  nuxtImportsWithoutUseI18n: boolean;
  topLevelNames: Set<string>;
  usesIdentifierT: boolean;
  lastImportEnd: number | null;
  firstStatementStart: number | null;
  semicolons: boolean;
  quote: "'" | '"';
  parseErrors: boolean;
}

function scriptFacts(ts: typeof TS, content: string, lang: string | null, nuxtAutoImport: boolean): ScriptFacts {
  const kind = lang === "ts" || lang === "tsx" ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(kind === ts.ScriptKind.TS ? "setup.ts" : "setup.js", content, ts.ScriptTarget.Latest, true, kind);
  const parseErrors = ((sf as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics ?? []).length > 0;
  const facts: ScriptFacts = { composerT: null, composerWithoutT: false, composerObject: false, useI18nLocal: null, useI18nDeclaredOtherwise: false, vueI18nImportWithoutUseI18n: false, nuxtImportsWithoutUseI18n: false, topLevelNames: new Set(), usesIdentifierT: false, lastImportEnd: null, firstStatementStart: null, semicolons: false, quote: "'", parseErrors };
  const declare = (n: TS.BindingName): void => {
    if (ts.isIdentifier(n)) facts.topLevelNames.add(n.text);
    else for (const el of n.elements) if (!ts.isOmittedExpression(el)) declare(el.name);
  };
  let importQuote: "'" | '"' | null = null;
  for (const st of sf.statements) {
    facts.firstStatementStart ??= st.getStart(sf);
    if (ts.isImportDeclaration(st)) {
      facts.lastImportEnd = st.getEnd();
      facts.semicolons = content.slice(st.getStart(sf), st.getEnd()).trimEnd().endsWith(";");
      const spec = st.moduleSpecifier;
      const mod = ts.isStringLiteral(spec) ? spec.text : "";
      if (importQuote === null && ts.isStringLiteral(spec)) importQuote = content[spec.getStart(sf)] === '"' ? '"' : "'";
      const clause = st.importClause;
      let importsUseI18n = false;
      if (clause?.name) facts.topLevelNames.add(clause.name.text);
      const nb = clause?.namedBindings;
      if (nb && ts.isNamespaceImport(nb)) facts.topLevelNames.add(nb.name.text);
      if (nb && ts.isNamedImports(nb)) {
        for (const el of nb.elements) {
          facts.topLevelNames.add(el.name.text);
          const imported = (el.propertyName ?? el.name).text;
          if (imported === "useI18n" && VUE_I18N_MODULES.has(mod)) {
            facts.useI18nLocal = el.name.text;
            importsUseI18n = true;
          }
        }
      }
      if (mod === "vue-i18n" && !importsUseI18n) facts.vueI18nImportWithoutUseI18n = true;
      if (mod === "#imports" && !importsUseI18n) facts.nuxtImportsWithoutUseI18n = true;
      continue;
    }
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) declare(d.name);
    } else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)) && st.name) facts.topLevelNames.add(st.name.text);
    if (facts.semicolons === false && facts.lastImportEnd === null) facts.semicolons = content.slice(st.getStart(sf), st.getEnd()).trimEnd().endsWith(";");
  }
  if (importQuote) facts.quote = importQuote;
  // `useI18n` resolves to vue-i18n only through an import from a vue-i18n module, or the Nuxt auto-import when nothing local shadows it.
  if (facts.useI18nLocal === null && facts.topLevelNames.has("useI18n")) facts.useI18nDeclaredOtherwise = true;
  const composerName = facts.useI18nLocal ?? (nuxtAutoImport && !facts.topLevelNames.has("useI18n") ? "useI18n" : null);
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st)) continue;
    const isConst = (st.declarationList.flags & ts.NodeFlags.Const) !== 0;
    for (const d of st.declarationList.declarations) {
      const init = d.initializer;
      if (!init || !ts.isCallExpression(init) || !ts.isIdentifier(init.expression) || composerName === null || init.expression.text !== composerName) continue;
      if (ts.isObjectBindingPattern(d.name)) {
        let found: string | null = null;
        for (const el of d.name.elements) {
          if (el.dotDotDotToken) continue;
          const prop = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : ts.isIdentifier(el.name) ? el.name.text : null;
          if (prop === "t" && ts.isIdentifier(el.name) && !el.initializer) found = el.name.text;
        }
        if (found && isConst) facts.composerT ??= found;
        else facts.composerWithoutT = true;
      } else facts.composerObject = true;
    }
  }
  // Any use of an identifier named `t` (excluding property names) makes adding a new `t` binding unsafe.
  const visit = (n: TS.Node): void => {
    if (ts.isIdentifier(n) && n.text === "t") {
      const p = n.parent;
      const propertyName = (ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n) || (ts.isPropertySignature(p) && p.name === n) || (ts.isPropertyDeclaration(p) && p.name === n) || (ts.isMethodDeclaration(p) && p.name === n);
      if (!propertyName) facts.usesIdentifierT = true;
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return facts;
}

/** Every template expression source text (interpolations and directive expressions), for identifier-conflict checks. */
function templateExpressionTexts(template: ElementNode): string[] {
  const out: string[] = [];
  const walk = (n: TemplateChildNode | ElementNode): void => {
    if (n.type === NODE.INTERPOLATION && n.content.type === NODE.SIMPLE_EXPRESSION) out.push(n.content.content);
    if (n.type === NODE.ELEMENT) {
      for (const d of directives(n)) {
        if (d.exp && d.exp.type === NODE.SIMPLE_EXPRESSION) out.push(d.exp.content);
        if (d.arg && d.arg.type === NODE.SIMPLE_EXPRESSION && !d.arg.isStatic) out.push(d.arg.content);
      }
      for (const c of n.children) walk(c);
    }
  };
  walk(template);
  return out;
}

/** True when the template already calls the global `$t` (unshadowed) somewhere. */
function templateUsesGlobalT(template: ElementNode): boolean {
  let found = false;
  const walk = (n: TemplateChildNode | ElementNode, shadowed: ReadonlySet<string>): void => {
    if (found) return;
    const check = (exp: Parameters<typeof expressionAst>[0]): void => {
      const ast = expressionAst(exp);
      if (!ast || ast === "ERROR") return;
      walkBabel(ast, (b: BabelNode) => {
        if (b.type === "CallExpression") {
          const c = b.callee as BabelNode;
          if (c.type === "Identifier" && c.name === "$t" && VUE_I18N_GLOBAL_FUNCTIONS.has("$t") && !shadowed.has("$t")) found = true;
        }
      });
    };
    if (n.type === NODE.INTERPOLATION) check(n.content);
    if (n.type === NODE.ELEMENT) {
      const own = declaredTemplateNames(n);
      const inner = own.length ? new Set([...shadowed, ...own]) : shadowed;
      for (const d of directives(n)) if (d.exp) check(d.exp);
      for (const c of n.children) walk(c, inner);
    }
  };
  walk(template, new Set());
  return found;
}

function lineStartAfter(text: string, offset: number): number {
  const nl = text.indexOf("\n", offset);
  return nl === -1 ? -1 : nl + 1;
}

function eolOfLineEndingAt(text: string, nlIndexPlusOne: number): string {
  return nlIndexPlusOne >= 2 && text[nlIndexPlusOne - 2] === "\r" ? "\r\n" : "\n";
}

/**
 * Resolves the translation binding for a whole .vue file (all occurrences share it).
 * `nuxtAutoImport`: the profile's Nuxt auto-import evidence for this path (ADR-056); `vueI18nEvidenced`: vue-i18n /
 * @nuxtjs/i18n is a recognized mechanism of the repository profile.
 */
export function resolveVueBinding(ts: typeof TS, text: string, sfc: ParsedSfc, options: { nuxtAutoImport: boolean; vueI18nEvidenced: boolean; rules?: BindingRulePolicy }): BindingResolution {
  const result = resolveFrameworkAndRules(ts, text, sfc, options, options.rules ?? NO_BINDING_RULES);
  if (!result.ok) return result;
  const rules = options.rules ?? NO_BINDING_RULES;
  // Unresolved (ambiguous or only POTENTIALLY applicable) rule statements block a result they contradict.
  const importAdded = result.insertions.some((i) => i.kind === "IMPORT_ADDITION");
  for (const u of rules.style.unresolved) {
    if ((u.value === "GLOBAL_T" && result.name !== "$t") || (u.value === "COMPOSER_T" && result.name === "$t")) {
      return { ok: false, reason: "RULE_UNRESOLVED", detail: `rule ${u.constraintId} (${u.value}, ${u.reason}) contradicts the selected binding ${result.name}; not resolved automatically`, requiredEdit: null };
    }
  }
  if (result.source === "ADDED_COMPOSER") {
    for (const u of rules.importStyle.unresolved) {
      if ((u.value === "EXPLICIT_IMPORT" && !importAdded) || (u.value === "AUTO_IMPORT" && importAdded)) {
        return { ok: false, reason: "RULE_UNRESOLVED", detail: `rule ${u.constraintId} (${u.value}, ${u.reason}) contradicts the planned useI18n import; not resolved automatically`, requiredEdit: null };
      }
    }
  }
  return result;
}

function resolveFrameworkAndRules(ts: typeof TS, text: string, sfc: ParsedSfc, options: { nuxtAutoImport: boolean; vueI18nEvidenced: boolean }, rules: BindingRulePolicy): BindingResolution {
  const block = (reason: string, detail: string, requiredEdit: string | null = null): BindingResolution => ({ ok: false, reason, detail, requiredEdit });
  if (!options.vueI18nEvidenced) return block("LOCALIZATION_MECHANISM_NOT_ESTABLISHED", "vue-i18n / @nuxtjs/i18n is not an established localization mechanism of this repository profile");
  if (!sfc.ok || !sfc.template) return block("TEMPLATE_NOT_ANALYSABLE", sfc.templateProblem ?? "no analysable template");
  const scripts = sfc.blocks.filter((b) => b.type === "script");
  if (scripts.some((b) => b.src !== null)) return block("EXTERNAL_SCRIPT_SRC", "a <script src> block cannot be analysed");
  const setups = scripts.filter((b) => b.setup);
  if (setups.length > 1) return block("MULTIPLE_SCRIPT_SETUP_BLOCKS", "more than one <script setup> block");
  const setup = setups[0] ?? null;
  const facts = setup ? scriptFacts(ts, text.slice(setup.contentStart, setup.contentEnd), setup.lang, options.nuxtAutoImport) : null;
  if (facts?.parseErrors) return block("SCRIPT_PARSE_ERRORS", "the <script setup> block has syntax errors; no binding can be established");
  if (rules.style.conflict) return block("RULE_CONFLICT", `binding style: ${rules.style.conflict}`);
  if (rules.importStyle.conflict) return block("RULE_CONFLICT", `useI18n import style: ${rules.importStyle.conflict}`);
  const pref = rules.style.value;
  const byRule = pref ? ` (repository rule ${rules.style.constraintIds.join(", ")}: ${pref})` : "";
  const usesGlobalT = templateUsesGlobalT(sfc.template);
  if (pref === "GLOBAL_T") {
    if (usesGlobalT) return { ok: true, name: "$t", source: "EXISTING_GLOBAL_T", insertions: [], detail: `the template already uses the global $t${byRule}` };
    if (facts?.composerT) return block("RULE_CONFLICT", `the repository rule ${rules.style.constraintIds.join(", ")} prefers $t, but this component uses \`${facts.composerT}\` from useI18n() and never $t, so $t availability is not established here; using \`${facts.composerT}\` would contradict the rule`, "$t('…') once $t availability is established, or a rule exception");
    return block("RULE_REQUIRES_UNESTABLISHED_BINDING", `the repository rule ${rules.style.constraintIds.join(", ")} prefers $t, but this component does not use $t, so its availability is not established; adding a useI18n() binding would contradict the rule`);
  }
  if (facts?.composerT) return { ok: true, name: facts.composerT, source: "EXISTING_COMPOSER", insertions: [], detail: `existing \`${facts.composerT}\` from useI18n() in <script setup>${byRule}` };
  if (pref === null && usesGlobalT) return { ok: true, name: "$t", source: "EXISTING_GLOBAL_T", insertions: [], detail: "the template already uses the global $t" };
  const wanted = "const { t } = useI18n()";
  if (!setup || !facts) return block("NO_SCRIPT_SETUP_BLOCK", "no <script setup> block exists; creating a script block is not permitted", `<script setup> … ${wanted} … </script>`);
  if (facts.composerWithoutT || facts.composerObject) return block("COMPOSER_WITHOUT_T", "useI18n() is already called without a `t` binding; changing it or adding a second call is not permitted", `add \`t\` to the existing useI18n() destructuring`);
  if (facts.useI18nDeclaredOtherwise) return block("IDENTIFIER_CONFLICT", "`useI18n` is declared locally by something other than a vue-i18n import", wanted);
  if (facts.usesIdentifierT || facts.topLevelNames.has("t") || scripts.some((b) => b !== setup && /(?<![\w$.])t(?![\w$])/.test(text.slice(b.contentStart, b.contentEnd))) || templateExpressionTexts(sfc.template).some((e) => /(?<![\w$.])t(?![\w$])/.test(e))) {
    return block("IDENTIFIER_CONFLICT", "an identifier named `t` already exists or is referenced; a new `t` binding could change behavior", wanted);
  }
  let needImport = facts.useI18nLocal === null && !options.nuxtAutoImport;
  const importRule = rules.importStyle.value;
  if (importRule === "AUTO_IMPORT" && needImport) return block("RULE_CONFLICT", `the repository rule ${rules.importStyle.constraintIds.join(", ")} says useI18n is auto-imported, but the repository profile establishes no Nuxt auto-import for this file; omitting the import is not safe`, "import { useI18n } from 'vue-i18n'");
  // An explicit-import rule under the Nuxt auto-import adds Nuxt's explicit form (`#imports`), never an unproven package import.
  const importModule = needImport ? "vue-i18n" : "#imports";
  if (importRule === "EXPLICIT_IMPORT" && facts.useI18nLocal === null && !needImport) needImport = true;
  if (needImport && importModule === "vue-i18n" && facts.vueI18nImportWithoutUseI18n) return block("IMPORT_MERGE_REQUIRED", "an import from 'vue-i18n' exists without useI18n; merging into it is not permitted", "import { useI18n } from 'vue-i18n'");
  if (needImport && importModule === "#imports" && facts.nuxtImportsWithoutUseI18n) return block("IMPORT_MERGE_REQUIRED", "an import from '#imports' exists without useI18n; merging into it is not permitted", "import { useI18n } from '#imports'");
  const callee = facts.useI18nLocal ?? "useI18n";
  const content = text.slice(setup.contentStart, setup.contentEnd);
  const semi = facts.semicolons ? ";" : "";
  // Insertion point: start of the line after the last top-level import, else start of the first statement's line.
  let at: number;
  if (facts.lastImportEnd !== null) {
    const ls = lineStartAfter(text, setup.contentStart + facts.lastImportEnd);
    if (ls === -1 || ls > setup.contentEnd) return block("INSERTION_POINT_UNRESOLVED", "no line break after the last import inside <script setup>", wanted);
    at = ls;
  } else if (facts.firstStatementStart !== null) {
    const abs = setup.contentStart + facts.firstStatementStart;
    at = text.lastIndexOf("\n", abs - 1) + 1;
    if (at < setup.contentStart) return block("INSERTION_POINT_UNRESOLVED", "the first statement shares a line with the <script setup> tag", wanted);
  } else {
    const ls = lineStartAfter(text, setup.contentStart - 1);
    if (ls === -1 || ls > setup.contentEnd || !content.includes("\n")) return block("INSERTION_POINT_UNRESOLVED", "empty single-line <script setup> block", wanted);
    at = ls;
  }
  const prevNl = at;
  const eol = prevNl > 0 ? eolOfLineEndingAt(text, prevNl) : "\n";
  const firstLine = facts.firstStatementStart !== null ? text.slice(text.lastIndexOf("\n", setup.contentStart + facts.firstStatementStart - 1) + 1, setup.contentStart + facts.firstStatementStart) : "";
  const indent = /^[ \t]*$/.test(firstLine) ? firstLine : "";
  const insertions: BindingInsertion[] = [];
  if (needImport) insertions.push({ kind: "IMPORT_ADDITION", offset: at, text: `${indent}import { useI18n } from ${facts.quote}${importModule}${facts.quote}${semi}${eol}` });
  insertions.push({ kind: "BINDING_ADDITION", offset: at, text: `${indent}const { t } = ${callee}()${semi}${eol}` });
  const ruleNotes = [byRule ? `binding${byRule}` : "", importRule ? `import (repository rule ${rules.importStyle.constraintIds.join(", ")}: ${importRule})` : "", pref === "COMPOSER_T" && usesGlobalT ? "existing $t expressions are left unchanged" : ""].filter(Boolean);
  const base = needImport ? `adds an explicit ${importModule} import and \`const { t } = useI18n()\` in <script setup>` : "adds `const { t } = useI18n()` in <script setup> (useI18n available through the established import or Nuxt auto-import)";
  return { ok: true, name: "t", source: "ADDED_COMPOSER", insertions, detail: ruleNotes.length ? `${base}; ${ruleNotes.join("; ")}` : base };
}
