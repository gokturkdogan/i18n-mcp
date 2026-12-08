import { posix } from "node:path";
import type { NuxtAppContext } from "./nuxt.js";
import { sanitizeExcerpt } from "./rules.js";

/**
 * Framework and localization-mechanism discovery from STATIC evidence only
 * (REPOSITORY_INTELLIGENCE §5–§6): package.json parsed as JSON data, framework
 * configuration file NAMES (never loaded or executed), source extensions and
 * import specifiers. Declared versions are ranges from manifests, not verified
 * installed versions. Detection never implies extraction support (PHASE 04).
 */

export type FrameworkId = "react" | "next" | "angular" | "vue" | "nuxt" | "svelte" | "sveltekit" | "solid" | "preact" | "astro" | "lit" | "plain-html-js";
export type MechanismId =
  | "i18next"
  | "next-intl"
  | "ngx-translate"
  | "transloco"
  | "angular-localize"
  | "vue-i18n"
  | "react-intl"
  | "lingui"
  | "svelte-i18n"
  | "nuxt-i18n"
  | "polyglot";
export type MechanismSupport = "KEY_RECOGNITION_SUPPORTED" | "KEY_RECOGNITION_PARTIAL" | "DETECTED_ONLY";
export type Confidence = "DECLARED" | "DECLARED_IN_ANCESTOR" | "SOURCE_EVIDENCE_ONLY";

const FRAMEWORKS: Array<{ id: Exclude<FrameworkId, "plain-html-js">; packages: string[] }> = [
  { id: "react", packages: ["react"] },
  { id: "next", packages: ["next"] },
  { id: "angular", packages: ["@angular/core"] },
  { id: "vue", packages: ["vue"] },
  { id: "nuxt", packages: ["nuxt"] },
  { id: "svelte", packages: ["svelte"] },
  { id: "sveltekit", packages: ["@sveltejs/kit"] },
  { id: "solid", packages: ["solid-js"] },
  { id: "preact", packages: ["preact"] },
  { id: "astro", packages: ["astro"] },
  { id: "lit", packages: ["lit"] },
];

export const MECHANISMS: Array<{ id: MechanismId; packages: string[]; support: MechanismSupport }> = [
  { id: "i18next", packages: ["i18next", "react-i18next", "next-i18next"], support: "KEY_RECOGNITION_SUPPORTED" },
  { id: "next-intl", packages: ["next-intl"], support: "KEY_RECOGNITION_SUPPORTED" },
  { id: "ngx-translate", packages: ["@ngx-translate/core"], support: "KEY_RECOGNITION_PARTIAL" },
  { id: "transloco", packages: ["@jsverse/transloco", "@ngneat/transloco"], support: "DETECTED_ONLY" },
  { id: "angular-localize", packages: ["@angular/localize"], support: "DETECTED_ONLY" },
  { id: "vue-i18n", packages: ["vue-i18n", "@intlify/core-base"], support: "KEY_RECOGNITION_PARTIAL" },
  { id: "react-intl", packages: ["react-intl", "@formatjs/intl"], support: "DETECTED_ONLY" },
  { id: "lingui", packages: ["@lingui/core", "@lingui/react", "@lingui/macro"], support: "DETECTED_ONLY" },
  { id: "svelte-i18n", packages: ["svelte-i18n"], support: "DETECTED_ONLY" },
  { id: "nuxt-i18n", packages: ["@nuxtjs/i18n"], support: "KEY_RECOGNITION_PARTIAL" },
  { id: "polyglot", packages: ["node-polyglot"], support: "DETECTED_ONLY" },
];

const CONFIG_FRAMEWORK: Array<[RegExp, FrameworkId | "vite"]> = [
  [/^angular\.json$/, "angular"],
  [/^next\.config\./, "next"],
  [/^nuxt\.config\./, "nuxt"],
  [/^svelte\.config\./, "svelte"],
  [/^vue\.config\./, "vue"],
  [/^astro\.config\./, "astro"],
  [/^vite\.config\./, "vite"],
];

/** Package name from an import specifier ("@scope/pkg/sub" → "@scope/pkg"; relative → null). */
export function packageOf(specifier: string): string | null {
  if (specifier.startsWith(".") || specifier.startsWith("/") || specifier.startsWith("node:")) return null;
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? (parts.length >= 2 ? `${parts[0]}/${parts[1]}` : null) : (parts[0] ?? null);
}

/** Declared dependency ranges of a package.json (JSON data; empty when malformed). */
export function manifestDependencies(text: string): Map<string, string> {
  const m = parseManifest({ path: "package.json", text });
  return new Map([...m.deps.entries()].map(([k, v]) => [k, v.version]));
}

export interface ManifestInput {
  path: string;
  text: string;
}

export interface Evidence {
  kind: "dependency" | "devDependency" | "peerDependency" | "config-file" | "import" | "file-extension";
  detail: string;
  path?: string;
}

export interface ApplicationReport {
  root: string;
  manifestPath: string | null;
  manifestStatus: "PARSED" | "MALFORMED" | "NONE";
  name: string | null;
  frameworks: Array<{ id: FrameworkId; confidence: Confidence; declaredVersions: Record<string, string>; evidence: Evidence[] }>;
  localization: Array<{ id: MechanismId; support: MechanismSupport; confidence: Confidence; declaredVersions: Record<string, string>; evidence: Evidence[] }>;
  sourceFiles: Record<string, number>;
  conflicts: string[];
}

export interface FrameworkReport {
  applications: ApplicationReport[];
  configFiles: Array<{ path: string; indicates: string }>;
  installedVersionsVerified: false;
  /** Extraction adapters by file type (detection never implies extraction support beyond these). */
  extractionSupport: string;
  /** Nuxt applications: srcDir, aliases, @nuxtjs/i18n registration and auto-import evidence (static, data only). */
  nuxt: NuxtAppContext[];
  /** Mechanisms detected anywhere (declared or imported). */
  mechanisms: Array<{ id: MechanismId; support: MechanismSupport; applications: string[] }>;
}

interface ParsedManifest {
  root: string;
  path: string;
  status: "PARSED" | "MALFORMED";
  name: string | null;
  deps: Map<string, { version: string; kind: Evidence["kind"] }>;
}

function parseManifest(m: ManifestInput): ParsedManifest {
  const root = posix.dirname(m.path) === "." ? "" : posix.dirname(m.path);
  const deps = new Map<string, { version: string; kind: Evidence["kind"] }>();
  let data: unknown;
  try {
    data = JSON.parse(m.text) as unknown;
  } catch {
    return { root, path: m.path, status: "MALFORMED", name: null, deps };
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) return { root, path: m.path, status: "MALFORMED", name: null, deps };
  const obj = data as Record<string, unknown>;
  for (const [field, kind] of [["dependencies", "dependency"], ["devDependencies", "devDependency"], ["peerDependencies", "peerDependency"]] as const) {
    const section = obj[field];
    if (section === null || typeof section !== "object" || Array.isArray(section)) continue;
    for (const [name, version] of Object.entries(section as Record<string, unknown>)) {
      if (typeof version === "string" && !deps.has(name)) deps.set(name, { version: sanitizeExcerpt(version).slice(0, 64), kind });
    }
  }
  const name = typeof obj.name === "string" ? sanitizeExcerpt(obj.name).slice(0, 100) : null;
  return { root, path: m.path, status: "PARSED", name, deps };
}

function inside(dir: string, path: string): boolean {
  return dir === "" || path === dir || path.startsWith(`${dir}/`);
}

export function detectFrameworks(manifests: readonly ManifestInput[], configPaths: readonly string[], sources: ReadonlyArray<{ path: string; imports: readonly string[] }>, templatePaths: readonly string[]): FrameworkReport {
  const parsed = manifests.map(parseManifest).sort((a, b) => b.root.length - a.root.length || (a.root < b.root ? -1 : 1));
  const nearest = (path: string): ParsedManifest | null => parsed.find((m) => inside(m.root, path)) ?? null;
  const ancestors = (m: ParsedManifest): ParsedManifest[] => parsed.filter((a) => a !== m && inside(a.root, m.root));

  const apps = new Map<string, { manifest: ParsedManifest | null; sources: Array<{ path: string; imports: readonly string[] }>; templates: string[]; configs: string[] }>();
  const appOf = (path: string) => {
    const m = nearest(path);
    const key = m ? m.root : "(no manifest)";
    if (!apps.has(key)) apps.set(key, { manifest: m, sources: [], templates: [], configs: [] });
    return apps.get(key) as { manifest: ParsedManifest | null; sources: Array<{ path: string; imports: readonly string[] }>; templates: string[]; configs: string[] };
  };
  for (const m of parsed) if (!apps.has(m.root)) apps.set(m.root, { manifest: m, sources: [], templates: [], configs: [] });
  for (const s of sources) appOf(s.path).sources.push(s);
  for (const t of templatePaths) appOf(t).templates.push(t);
  const configFiles: FrameworkReport["configFiles"] = [];
  for (const c of configPaths) {
    const base = posix.basename(c);
    const hit = CONFIG_FRAMEWORK.find(([re]) => re.test(base));
    configFiles.push({ path: c, indicates: hit ? hit[1] : "framework/tooling configuration (not loaded)" });
    appOf(c).configs.push(c);
  }

  const applications: ApplicationReport[] = [];
  for (const [root, app] of [...apps.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const m = app.manifest;
    const ancestorDeps = m ? ancestors(m) : parsed.filter((a) => a.root === "");
    const imported = new Map<string, string>();
    for (const s of app.sources) for (const spec of s.imports) {
      const pkg = packageOf(spec);
      if (pkg && !imported.has(pkg)) imported.set(pkg, s.path);
    }
    const classify = (packages: string[]): { confidence: Confidence; declaredVersions: Record<string, string>; evidence: Evidence[] } | null => {
      const declaredVersions: Record<string, string> = {};
      const evidence: Evidence[] = [];
      let confidence: Confidence | null = null;
      for (const p of packages) {
        const own = m?.deps.get(p);
        if (own) {
          declaredVersions[p] = own.version;
          evidence.push({ kind: own.kind, detail: `${p}@${own.version}`, path: m?.path as string });
          confidence = "DECLARED";
        }
      }
      for (const p of packages) {
        const from = imported.get(p) ?? [...imported.entries()].find(([k]) => k === p)?.[1];
        if (from) evidence.push({ kind: "import", detail: p, path: from });
      }
      if (confidence === null) {
        for (const a of ancestorDeps) for (const p of packages) {
          const d = a.deps.get(p);
          if (d && (imported.has(p) || packages.some((q) => imported.has(q)))) {
            declaredVersions[p] = d.version;
            evidence.push({ kind: d.kind, detail: `${p}@${d.version} (ancestor manifest)`, path: a.path });
            confidence = "DECLARED_IN_ANCESTOR";
          }
        }
      }
      if (confidence === null && packages.some((p) => imported.has(p))) confidence = "SOURCE_EVIDENCE_ONLY";
      return confidence === null ? null : { confidence, declaredVersions, evidence: evidence.slice(0, 10) };
    };
    const frameworks: ApplicationReport["frameworks"] = [];
    for (const f of FRAMEWORKS) {
      const c = classify(f.packages);
      const cfg = app.configs.filter((p) => CONFIG_FRAMEWORK.some(([re, id]) => id === f.id && re.test(posix.basename(p))));
      if (c) frameworks.push({ id: f.id, ...c, evidence: [...c.evidence, ...cfg.map((p): Evidence => ({ kind: "config-file", detail: posix.basename(p), path: p }))] });
      else if (cfg.length > 0) frameworks.push({ id: f.id, confidence: "SOURCE_EVIDENCE_ONLY", declaredVersions: {}, evidence: cfg.map((p) => ({ kind: "config-file", detail: posix.basename(p), path: p })) });
    }
    const sourceFiles: Record<string, number> = {};
    for (const p of [...app.sources.map((s) => s.path), ...app.templates]) {
      const ext = posix.extname(p).toLowerCase() || "(none)";
      sourceFiles[ext] = (sourceFiles[ext] ?? 0) + 1;
    }
    if (frameworks.length === 0 && app.templates.some((t) => /\.html?$/i.test(t))) {
      frameworks.push({ id: "plain-html-js", confidence: "SOURCE_EVIDENCE_ONLY", declaredVersions: {}, evidence: [{ kind: "file-extension", detail: `${app.templates.filter((t) => /\.html?$/i.test(t)).length} HTML file(s), no framework dependency or import` }] });
    }
    const localization: ApplicationReport["localization"] = [];
    for (const mech of MECHANISMS) {
      const c = classify(mech.packages);
      if (c) localization.push({ id: mech.id, support: mech.support, ...c });
    }
    const ui = new Set(frameworks.map((f) => f.id));
    const families = new Set([...ui].map((id) => (id === "next" || id === "preact" ? "react" : id === "nuxt" ? "vue" : id === "sveltekit" ? "svelte" : id)));
    families.delete("plain-html-js");
    const conflicts = families.size > 1 ? [`MULTIPLE_UI_FRAMEWORKS: ${[...families].sort().join(", ")}`] : [];
    if (localization.length > 1) conflicts.push(`MULTIPLE_LOCALIZATION_MECHANISMS: ${localization.map((l) => l.id).join(", ")}`);
    if (m?.status === "MALFORMED") conflicts.push("MALFORMED_MANIFEST: dependencies could not be read; only source evidence used");
    if (!m && app.sources.length + app.templates.length === 0) continue;
    applications.push({ root, manifestPath: m?.path ?? null, manifestStatus: m ? m.status : "NONE", name: m?.name ?? null, frameworks, localization, sourceFiles, conflicts });
  }
  const mechanisms = new Map<MechanismId, { support: MechanismSupport; applications: string[] }>();
  for (const a of applications) for (const l of a.localization) {
    const e = mechanisms.get(l.id) ?? { support: l.support, applications: [] };
    e.applications.push(a.root);
    mechanisms.set(l.id, e);
  }
  return {
    applications,
    configFiles,
    installedVersionsVerified: false,
    extractionSupport: "html@1 (.html, .htm); vue-sfc@1 (.vue templates). Other detected frameworks have no extraction adapter (BLK-008).",
    nuxt: [],
    mechanisms: [...mechanisms.entries()].map(([id, v]) => ({ id, ...v })).sort((a, b) => (a.id < b.id ? -1 : 1)),
  };
}
