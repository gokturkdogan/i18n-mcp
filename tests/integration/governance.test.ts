import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { TOOL_INFO } from "../../src/tools/tool-info.js";
import { PROJECT_ROOT } from "../helpers/harness.js";

/**
 * Repository governance and documentation integrity. These are textual checks: they prove that the instruction files
 * exist and point to the canonical AGENTS.md and that first-party links resolve — not that any agent obeys them.
 */

const TARGET_RULE_FILES = new Set(["AGENTS.md", "CLAUDE.md", "README.md", "CONTRIBUTING.md"]);

const read = (rel: string): string => readFileSync(resolve(PROJECT_ROOT, rel), "utf8");

/** First-party Markdown files: the repository root and docs/ (never node_modules or build output). */
function markdownFiles(): string[] {
  const out = readdirSync(PROJECT_ROOT).filter((n) => n.endsWith(".md"));
  for (const n of readdirSync(resolve(PROJECT_ROOT, "docs"))) if (n.endsWith(".md")) out.push(`docs/${n}`);
  return out.sort();
}

/** Relative link and image targets of a Markdown file (external URLs, mail links and pure anchors excluded). */
function localTargets(file: string): string[] {
  const text = read(file).replace(/```[\s\S]*?```/g, "");
  const raw = [...text.matchAll(/\]\(([^)\s]+)\)/g), ...text.matchAll(/<img[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1] as string);
  return raw.filter((t) => !/^(https?:|mailto:|#)/.test(t)).map((t) => t.split("#")[0] as string);
}

/** Minimal matcher for the package.json `files` patterns used here (`*` within a segment, `**` across segments). */
function packagedMatcher(): (rel: string) => boolean {
  const pkg = JSON.parse(read("package.json")) as { files: string[] };
  const toRegExp = (pattern: string): RegExp =>
    new RegExp(`^${pattern.split("**/").map((part) => part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")).join("(?:.*/)?")}$`);
  const res = pkg.files.map(toRegExp);
  return (rel) => rel === "README.md" || rel === "package.json" || res.some((r) => r.test(rel));
}

describe("Repository governance files", () => {
  it("AGENTS.md is the canonical governance and keeps the critical prohibitions directly visible", () => {
    const agents = read("AGENTS.md");
    for (const rule of [
      "Never send requests to the real localization API",
      "Never weaken an invariant",
      "Never fabricate evidence",
      "UNBOUNDED_DYNAMIC_KEY_POLICY = WARN_ONLY",
      "**One click (owner decision):**",
      "No MCP tool sends or writes",
      "`ATOMIC_SAME_DIRECTORY` stays refused",
      "Explicit owner approval required",
      "pnpm check",
    ])
      expect(agents, rule).toContain(rule);
  });

  it("CLAUDE.md imports AGENTS.md with the Claude Code import syntax and duplicates no governance", () => {
    const claude = read("CLAUDE.md");
    expect(claude.split("\n")).toContain("@AGENTS.md");
    expect(claude.split("\n").length).toBeLessThan(15);
  });

  it("the single Cursor project rule is always applied and requires reading AGENTS.md", () => {
    expect(readdirSync(resolve(PROJECT_ROOT, ".cursor/rules"))).toEqual(["project.mdc"]);
    const rule = read(".cursor/rules/project.mdc");
    const front = /^---\n([\s\S]*?)\n---\n/.exec(rule)?.[1] ?? "";
    expect(front).toMatch(/^description: \S.+$/m);
    expect(front).toMatch(/^alwaysApply: true$/m);
    expect(rule).toContain("read `AGENTS.md`");
    expect(existsSync(resolve(PROJECT_ROOT, ".cursorrules"))).toBe(false);
  });
});

describe("Documentation integrity", () => {
  it("every authoritative document exists", () => {
    for (const f of [
      "README.md", "AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md", "SECURITY.md", "CHANGELOG.md", "THIRD_PARTY_NOTICES.md",
      "docs/ARCHITECTURE.md", "docs/PROJECT_REQUIREMENTS.md", "docs/SECURITY_POLICY.md", "docs/API_CONTRACT.md", "docs/MCP_TOOL_CONTRACTS.md",
      "docs/GIT_SCOPE_POLICY.md", "docs/EXTRACTION_POLICY.md", "docs/REPOSITORY_INTELLIGENCE.md", "docs/KEY_TRANSLATION_POLICY.md",
      "docs/REPLACEMENT_POLICY.md", "docs/UI_SPECIFICATION.md", "docs/INSTALLATION.md", "docs/OPERATIONS.md", "docs/TESTING.md",
    ])
      expect(existsSync(resolve(PROJECT_ROOT, f)), f).toBe(true);
  });

  it("every first-party Markdown link and image resolves inside the repository", () => {
    const broken: string[] = [];
    for (const file of markdownFiles())
      for (const target of localTargets(file)) {
        const abs = resolve(PROJECT_ROOT, dirname(file), target);
        if (relative(PROJECT_ROOT, abs).startsWith("..") || !existsSync(abs)) broken.push(`${file} → ${target}`);
      }
    expect(broken).toEqual([]);
  });

  it("links in the packaged documents resolve inside the package", () => {
    const packaged = packagedMatcher();
    const outside: string[] = [];
    for (const file of ["README.md", "docs/INSTALLATION.md", "docs/OPERATIONS.md"]) {
      expect(packaged(file), file).toBe(true);
      for (const target of localTargets(file)) {
        const rel = relative(PROJECT_ROOT, resolve(PROJECT_ROOT, dirname(file), target)).split("\\").join("/");
        if (!packaged(rel)) outside.push(`${file} → ${target}`);
      }
    }
    expect(outside).toEqual([]);
  });

  it("diagrams carry no implementation counts, and every tool count stated in a document is the current one", () => {
    for (const svg of readdirSync(resolve(PROJECT_ROOT, "docs/assets")).filter((n) => n.endsWith(".svg")))
      expect(read(`docs/assets/${svg}`), svg).not.toMatch(/\b\d+\s+(?:tools?|prompts?|tests?|files?)\b/i);
    const stated = markdownFiles().flatMap((f) => [...read(f).matchAll(/\b(\d+)(?:\*\*)?\s+(?:strict\s+)?tools\b/g)].map((m) => `${f}: ${m[1] as string}`));
    expect(stated.length).toBeGreaterThan(0);
    expect(stated.filter((s) => !s.endsWith(`: ${TOOL_INFO.length}`))).toEqual([]);
  });

  it("every documentation asset is referenced by a document (no orphaned images)", () => {
    const referenced = new Set(markdownFiles().flatMap((f) => localTargets(f).map((t) => relative(PROJECT_ROOT, resolve(PROJECT_ROOT, dirname(f), t)))));
    const assets = readdirSync(resolve(PROJECT_ROOT, "docs/assets")).map((n) => join("docs", "assets", n));
    expect(assets.filter((a) => statSync(resolve(PROJECT_ROOT, a)).isFile() && !referenced.has(a))).toEqual([]);
  });

  it("runtime messages point only to documents that exist", () => {
    const missing: string[] = [];
    const walk = (dir: string): void => {
      for (const n of readdirSync(dir)) {
        const f = join(dir, n);
        if (statSync(f).isDirectory()) walk(f);
        else if (f.endsWith(".ts"))
          for (const m of readFileSync(f, "utf8").matchAll(/\b(?:docs\/)?([A-Z][A-Z_]+\.md)\b/g)) {
            const name = m[1] as string;
            if (TARGET_RULE_FILES.has(name)) continue; // names of rule files in TARGET repositories, not our documents
            if (!existsSync(resolve(PROJECT_ROOT, "docs", name)) && !existsSync(resolve(PROJECT_ROOT, name))) missing.push(`${relative(PROJECT_ROOT, f)}: ${name}`);
          }
      }
    };
    walk(resolve(PROJECT_ROOT, "src"));
    expect(missing).toEqual([]);
  });

  it("documents named in runtime strings are shipped in the package (installed users can open them)", () => {
    const packaged = packagedMatcher();
    const named: string[] = [];
    const walk = (dir: string): void => {
      for (const n of readdirSync(dir)) {
        const f = join(dir, n);
        if (statSync(f).isDirectory()) walk(f);
        else if (f.endsWith(".ts")) {
          // String and template literals only (parsed, never executed): comments are maintainer notes, not runtime text.
          const visit = (node: ts.Node): void => {
            if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node))
              for (const m of node.text.matchAll(/\b(docs\/)?([A-Z][A-Z_]+\.md)\b/g)) {
                const name = m[2] as string;
                if (TARGET_RULE_FILES.has(name)) continue; // rule files of TARGET repositories, not our documents
                const rel = m[1] || existsSync(resolve(PROJECT_ROOT, "docs", name)) ? `docs/${name}` : name;
                if (!packaged(rel)) named.push(`${relative(PROJECT_ROOT, f)}: ${rel}`);
              }
            ts.forEachChild(node, visit);
          };
          visit(ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true));
        }
      }
    };
    walk(resolve(PROJECT_ROOT, "src"));
    expect(named).toEqual([]);
  });
});
