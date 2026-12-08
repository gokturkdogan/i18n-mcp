import { posix } from "node:path";
import type * as TS from "typescript";
import { relativePathProblem } from "../scope/path-policy.js";
import { sanitizeExcerpt } from "./rules.js";

/**
 * Nuxt evidence and alias resolution (PHASE 04.1, REPOSITORY_INTELLIGENCE §5a, ADR-057).
 *
 * `nuxt.config.*` is parsed with the TypeScript PARSER as data: only literal
 * values of a top-level `defineNuxtConfig({...})` / `export default {...}`
 * object are read. Nothing is executed, imported, transpiled or evaluated;
 * `nuxt prepare` is never run and generated `.nuxt/` output is never read.
 *
 * Aliases: `~`/`@` → srcDir, `~~`/`@@` → rootDir, `#shared` → <root>/shared
 * (Nuxt ≥ 4 or compatibilityVersion 4, and the directory exists in the Git
 * inventory). Virtual modules (`#app`, `#imports`, `#build`, `#components`,
 * `#internal/…`, any other `#…`) are never resolved. A resolution never leaves
 * the canonical repository and only targets Git-enumerated inventory files.
 */

export type SrcDirProvenance = "NUXT_CONFIG_LITERAL" | "NUXT4_APP_DIRECTORY" | "NUXT3_ROOT_DEFAULT" | "UNRESOLVED";

export interface NuxtConfigFacts {
  status: "PARSED" | "PARSE_ERROR" | "NO_STATIC_CONFIG_OBJECT";
  /** Module names when the `modules` array is fully literal; null when absent or not statically resolvable. */
  modules: string[] | null;
  modulesComplete: boolean;
  /** Literal srcDir, null when absent, or the sentinel "UNRESOLVED" when not statically resolvable. */
  srcDir: string | null;
  autoImport: boolean | null | "UNRESOLVED";
  compatibilityVersion: number | null;
  /** String fields hold the sentinel "UNRESOLVED" when present but not statically resolvable. */
  i18n: { present: boolean; langDir: string | null; detectBrowserLanguage: boolean | null | "UNRESOLVED"; strategy: string | null };
  customAliases: string[];
}

export interface NuxtAppContext {
  root: string;
  configPath: string | null;
  config: NuxtConfigFacts | null;
  nuxtMajor: number | null;
  srcDir: string | null;
  srcDirProvenance: SrcDirProvenance;
  i18nModule: { declared: boolean; registered: "YES" | "NO" | "UNKNOWN" };
  autoImports: { useI18n: boolean; reason: string };
  aliases: Array<{ alias: string; target: string | null; status: "RESOLVED" | "UNRESOLVED" | "VIRTUAL_NEVER_RESOLVED"; reason: string }>;
}

const NUXT_CONFIG = /^nuxt\.config\.(js|cjs|mjs|ts|mts|cts)$/;

function unwrap(ts: typeof TS, e: TS.Expression): TS.Expression {
  let x = e;
  while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x) || ts.isSatisfiesExpression(x) || ts.isTypeAssertionExpression(x)) x = x.expression;
  return x;
}

function propName(ts: typeof TS, n: TS.PropertyName): string | null {
  if (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  return null;
}

function objectProps(ts: typeof TS, o: TS.ObjectLiteralExpression): Map<string, TS.Expression | null> {
  const out = new Map<string, TS.Expression | null>();
  for (const p of o.properties) {
    if (ts.isPropertyAssignment(p)) {
      const k = propName(ts, p.name);
      if (k !== null) out.set(k, p.initializer);
    } else if (ts.isShorthandPropertyAssignment(p)) out.set(p.name.text, null);
    else if (ts.isSpreadAssignment(p)) out.set("...", null);
  }
  return out;
}

/** Literal value; the string sentinel "UNRESOLVED" when not a literal. */
function literalOf(ts: typeof TS, e: TS.Expression | null | undefined): string | boolean | number {
  if (!e) return "UNRESOLVED";
  const x = unwrap(ts, e);
  if (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) return x.text;
  if (x.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (x.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (ts.isNumericLiteral(x)) return Number(x.text);
  return "UNRESOLVED";
}

/** Static facts of a nuxt.config file (TypeScript parser, data only). */
export function analyzeNuxtConfig(ts: typeof TS, path: string, text: string): NuxtConfigFacts {
  const facts: NuxtConfigFacts = { status: "NO_STATIC_CONFIG_OBJECT", modules: null, modulesComplete: false, srcDir: null, autoImport: null, compatibilityVersion: null, i18n: { present: false, langDir: null, detectBrowserLanguage: null, strategy: null }, customAliases: [] };
  const kind = /\.(c|m)?ts$/.test(path) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, false, kind);
  if (((sf as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics?.length ?? 0) > 0) return { ...facts, status: "PARSE_ERROR" };
  let obj: TS.ObjectLiteralExpression | null = null;
  for (const s of sf.statements) {
    if (!ts.isExportAssignment(s)) continue;
    let x = unwrap(ts, s.expression);
    if (ts.isCallExpression(x) && ts.isIdentifier(x.expression) && x.expression.text === "defineNuxtConfig" && x.arguments[0]) x = unwrap(ts, x.arguments[0]);
    if (ts.isObjectLiteralExpression(x)) obj = x;
  }
  if (!obj) return facts;
  facts.status = "PARSED";
  const props = objectProps(ts, obj);
  const spread = props.has("...");
  const modules = props.get("modules");
  if (modules !== undefined) {
    const m = modules ? unwrap(ts, modules) : null;
    if (m && ts.isArrayLiteralExpression(m)) {
      const names: string[] = [];
      let complete = true;
      for (const el of m.elements) {
        const u = unwrap(ts, el);
        const first = ts.isArrayLiteralExpression(u) ? u.elements[0] : u;
        const v = first ? literalOf(ts, first) : "UNRESOLVED";
        if (typeof v === "string" && v !== "UNRESOLVED") names.push(sanitizeExcerpt(v).slice(0, 120));
        else complete = false;
      }
      facts.modules = names;
      facts.modulesComplete = complete && !spread;
    }
  } else facts.modulesComplete = !spread;
  if (props.has("srcDir")) {
    const v = literalOf(ts, props.get("srcDir"));
    facts.srcDir = typeof v === "string" && v !== "UNRESOLVED" ? v : "UNRESOLVED";
  } else if (spread) facts.srcDir = "UNRESOLVED";
  const imports = props.get("imports");
  if (imports !== undefined) {
    const io = imports ? unwrap(ts, imports) : null;
    if (io && ts.isObjectLiteralExpression(io)) {
      const ip = objectProps(ts, io);
      if (ip.has("autoImport")) {
        const v = literalOf(ts, ip.get("autoImport"));
        facts.autoImport = typeof v === "boolean" ? v : "UNRESOLVED";
      }
    } else facts.autoImport = "UNRESOLVED";
  } else if (spread) facts.autoImport = "UNRESOLVED";
  const future = props.get("future");
  if (future) {
    const fo = unwrap(ts, future);
    if (ts.isObjectLiteralExpression(fo)) {
      const v = literalOf(ts, objectProps(ts, fo).get("compatibilityVersion"));
      if (typeof v === "number") facts.compatibilityVersion = v;
    }
  }
  const i18n = props.get("i18n");
  if (i18n !== undefined) {
    facts.i18n.present = true;
    const o = i18n ? unwrap(ts, i18n) : null;
    if (o && ts.isObjectLiteralExpression(o)) {
      const ip = objectProps(ts, o);
      const lit = (k: string): string | boolean | null => {
        if (!ip.has(k)) return null;
        const v = literalOf(ts, ip.get(k));
        return typeof v === "number" ? "UNRESOLVED" : v;
      };
      const ld = lit("langDir");
      facts.i18n.langDir = typeof ld === "string" ? (ld === "UNRESOLVED" ? ld : sanitizeExcerpt(ld).slice(0, 200)) : ld === null ? null : "UNRESOLVED";
      const dbl = lit("detectBrowserLanguage");
      facts.i18n.detectBrowserLanguage = dbl === false ? false : dbl === null ? null : "UNRESOLVED";
      const st = lit("strategy");
      facts.i18n.strategy = typeof st === "string" ? (st === "UNRESOLVED" ? st : sanitizeExcerpt(st).slice(0, 40)) : st === null ? null : "UNRESOLVED";
    } else {
      facts.i18n.langDir = "UNRESOLVED";
      facts.i18n.detectBrowserLanguage = "UNRESOLVED";
      facts.i18n.strategy = "UNRESOLVED";
    }
  }
  const alias = props.get("alias");
  if (alias) {
    const ao = unwrap(ts, alias);
    if (ts.isObjectLiteralExpression(ao)) facts.customAliases = [...objectProps(ts, ao).keys()].map((k) => sanitizeExcerpt(k).slice(0, 60)).slice(0, 50);
    else facts.customAliases = ["(not statically resolvable)"];
  }
  return facts;
}

function majorOf(range: string | undefined): number | null {
  if (!range) return null;
  const m = /(\d+)(?:\.\d+)?/.exec(range);
  return m ? Number(m[1]) : null;
}

function within(dir: string, path: string): boolean {
  return dir === "" || path === dir || path.startsWith(`${dir}/`);
}

function normalizeInRepo(root: string, rel: string): string | null {
  const joined = posix.normalize(posix.join(root === "" ? "." : root, rel)).replace(/\/$/, "");
  if (joined === "." || joined === "") return "";
  if (joined.startsWith("..") || joined.startsWith("/") || relativePathProblem(joined)) return null;
  return joined;
}

export interface NuxtInputs {
  manifests: ReadonlyArray<{ path: string; deps: ReadonlyMap<string, string> }>;
  configs: ReadonlyArray<{ path: string; text: string }>;
  /** Every Git-enumerated repository path (for directory evidence only; nothing is read). */
  allPaths: ReadonlySet<string>;
}

/** Per-application Nuxt facts for every manifest that declares `nuxt`. */
export function nuxtContexts(ts: typeof TS, input: NuxtInputs): NuxtAppContext[] {
  const out: NuxtAppContext[] = [];
  const hasDir = (dir: string): boolean => {
    for (const p of input.allPaths) if (p.startsWith(`${dir}/`)) return true;
    return false;
  };
  for (const m of input.manifests) {
    if (!m.deps.has("nuxt")) continue;
    const root = posix.dirname(m.path) === "." ? "" : posix.dirname(m.path);
    const cfgFile = input.configs.find((c) => (posix.dirname(c.path) === "." ? "" : posix.dirname(c.path)) === root && NUXT_CONFIG.test(posix.basename(c.path))) ?? null;
    const config = cfgFile ? analyzeNuxtConfig(ts, cfgFile.path, cfgFile.text) : null;
    const nuxtMajor = majorOf(m.deps.get("nuxt"));
    const v4 = (nuxtMajor !== null && nuxtMajor >= 4) || config?.compatibilityVersion === 4;
    let srcDir: string | null = null;
    let srcDirProvenance: SrcDirProvenance = "UNRESOLVED";
    if (config?.srcDir === "UNRESOLVED" || config?.status === "PARSE_ERROR") srcDirProvenance = "UNRESOLVED";
    else if (typeof config?.srcDir === "string") {
      srcDir = normalizeInRepo(root, config.srcDir);
      srcDirProvenance = srcDir === null ? "UNRESOLVED" : "NUXT_CONFIG_LITERAL";
    } else if (v4) {
      const app = root === "" ? "app" : `${root}/app`;
      if (hasDir(app)) [srcDir, srcDirProvenance] = [app, "NUXT4_APP_DIRECTORY"];
    } else if (nuxtMajor === 3) [srcDir, srcDirProvenance] = [root, "NUXT3_ROOT_DEFAULT"];
    const declared = m.deps.has("@nuxtjs/i18n");
    const registered: NuxtAppContext["i18nModule"]["registered"] = !config || config.status !== "PARSED" ? "UNKNOWN" : config.modules?.includes("@nuxtjs/i18n") ? "YES" : config.modulesComplete ? "NO" : "UNKNOWN";
    let useI18n = false;
    let reason: string;
    if (!declared) reason = "@nuxtjs/i18n is not declared in the manifest";
    else if (registered === "NO") reason = "@nuxtjs/i18n is declared but not registered in the statically readable modules list";
    else if (config?.autoImport === false) reason = "imports.autoImport is false in nuxt.config";
    else if (config?.autoImport === "UNRESOLVED") reason = "imports.autoImport is not statically resolvable";
    else {
      useI18n = true;
      reason = registered === "YES" ? "nuxt + @nuxtjs/i18n declared and registered in nuxt.config modules" : "nuxt + @nuxtjs/i18n declared (module registration not statically confirmed)";
    }
    const sharedDir = root === "" ? "shared" : `${root}/shared`;
    const aliases: NuxtAppContext["aliases"] = [
      ...["~", "@"].map((alias) => ({ alias, target: srcDir, status: srcDir === null ? ("UNRESOLVED" as const) : ("RESOLVED" as const), reason: srcDir === null ? "srcDir not established" : `srcDir (${srcDirProvenance})` })),
      ...["~~", "@@"].map((alias) => ({ alias, target: root, status: "RESOLVED" as const, reason: "rootDir (application manifest directory)" })),
      v4 && hasDir(sharedDir)
        ? { alias: "#shared", target: sharedDir, status: "RESOLVED" as const, reason: "Nuxt ≥ 4 shared directory present" }
        : { alias: "#shared", target: null, status: "UNRESOLVED" as const, reason: v4 ? "shared/ directory not in the Git inventory" : "Nuxt < 4 without compatibilityVersion 4" },
      { alias: "#app, #imports, #build, #components, #internal, other #…", target: null, status: "VIRTUAL_NEVER_RESOLVED" as const, reason: "virtual or generated modules are never resolved (no .nuxt access)" },
      ...(config?.customAliases ?? []).map((a) => ({ alias: a, target: null, status: "UNRESOLVED" as const, reason: "custom nuxt.config alias (not resolved)" })),
    ];
    out.push({ root, configPath: cfgFile?.path ?? null, config, nuxtMajor, srcDir, srcDirProvenance, i18nModule: { declared, registered }, autoImports: { useI18n, reason }, aliases });
  }
  return out.sort((a, b) => b.root.length - a.root.length);
}

export function nuxtContextFor(contexts: readonly NuxtAppContext[], path: string): NuxtAppContext | null {
  return contexts.find((c) => within(c.root, path)) ?? null;
}

export function isAliasSpecifier(spec: string): boolean {
  return /^(~~?|@@?)\//.test(spec) || spec === "~" || spec === "@" || spec.startsWith("#");
}

export type AliasResolution = { status: "RESOLVED"; base: string } | { status: "UNRESOLVED"; reason: string } | { status: "NOT_ALIAS" };

/** Maps an alias specifier to a repository-relative base path (no extension probing; never outside the repository). */
export function resolveAlias(contexts: readonly NuxtAppContext[], fromPath: string, spec: string): AliasResolution {
  if (!isAliasSpecifier(spec)) return { status: "NOT_ALIAS" };
  const ctx = nuxtContextFor(contexts, fromPath);
  if (!ctx) return { status: "UNRESOLVED", reason: "NO_NUXT_CONTEXT" };
  const m = /^(~~|@@|~|@|#shared)(?:\/(.*))?$/.exec(spec);
  if (!m) return { status: "UNRESOLVED", reason: "VIRTUAL_OR_UNKNOWN_ALIAS" };
  const alias = ctx.aliases.find((a) => a.alias === m[1]);
  if (!alias || alias.status !== "RESOLVED" || alias.target === null) return { status: "UNRESOLVED", reason: `ALIAS_TARGET_UNRESOLVED (${m[1] as string})` };
  const base = normalizeInRepo(alias.target, m[2] ?? "");
  if (base === null || !within(ctx.root, base)) return { status: "UNRESOLVED", reason: "OUTSIDE_APPLICATION_OR_REPOSITORY" };
  return { status: "RESOLVED", base };
}
