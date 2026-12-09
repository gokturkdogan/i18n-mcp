import { expect } from "vitest";
import type { connectHarness } from "./harness.js";
import { structured } from "./harness.js";
import { fixtureRepo, type FixtureRepo } from "./temp-repo.js";
import { NUXT_DRAFT_BASELINE } from "./vue-fixture.js";

/**
 * PHASE 08 synthetic replacement fixtures. Every repository here is a temporary, freshly created SYNTHETIC Nuxt 4 /
 * @nuxtjs/i18n project (no company source). The pipeline helper drives the real tools end to end; keys and English
 * values play the Cursor Agent's proposals.
 */

type H = Awaited<ReturnType<typeof connectHarness>>;

export const REPLACE_BASELINE: Record<string, string> = { ...NUXT_DRAFT_BASELINE };

export function replaceRepo(extra: Record<string, string | Buffer> = {}, name = "lumen-nuxt-shop"): FixtureRepo {
  return fixtureRepo({ ...REPLACE_BASELINE, ...extra }, { name });
}

export async function call<T = Record<string, unknown>>(h: H, name: string, args: Record<string, unknown>) {
  const r = await h.client.callTool({ name, arguments: args });
  const content = r.content as Array<{ text: string }>;
  const sc = (r.structuredContent === undefined ? {} : structured(r)) as T;
  return { isError: r.isError === true, sc, text: content.map((c) => c.text).join("\n"), content };
}

export interface Pipeline {
  scopeId: string;
  profileId: string;
  extractionId: string;
  draftId: string;
  revision: number;
  candidates: Array<{ candidateId: string; tr: string; path: string; context: { component: string } }>;
  plan: { planId: string; fingerprint: string; sha256: string };
  json: string;
}

/** Runs the real pipeline; `propose(tr, component, index)` returns [key, en] for each candidate (in inventory order). */
export async function pipeline(h: H, repo: FixtureRepo, propose: (tr: string, component: string, index: number) => [string, string], options: { brandIds?: string[]; tags?: string[]; keep?: (c: { tr: string; component: string }) => boolean } = {}): Promise<Pipeline> {
  const s = await call<{ scope: { scopeId: string } }>(h, "localization_scan_git_scope", { workspacePath: repo.root, useRoots: false });
  expect(s.isError, s.text).toBe(false);
  const d = await call<{ profile: { profileId: string } }>(h, "localization_discover_repository", { scopeId: s.sc.scope.scopeId });
  let x = await call<{ extraction: { extractionId: string } }>(h, "localization_extract_static_texts", { scopeId: s.sc.scope.scopeId, profileId: d.sc.profile.profileId });
  expect(x.isError, x.text).toBe(false);
  if (options.keep) {
    const all = (await call<{ candidates: Array<{ candidateId: string; display: string; context?: { component?: string } }> }>(h, "localization_get_extraction", { extractionId: x.sc.extraction.extractionId, section: "candidates" })).sc.candidates;
    const keep = all.filter((c) => (options.keep as NonNullable<typeof options.keep>)({ tr: c.display, component: c.context?.component ?? "" })).map((c) => c.candidateId);
    x = await call(h, "localization_narrow_extraction", { extractionId: x.sc.extraction.extractionId, keepCandidateIds: keep });
  }
  const p = await call<{ draft: { draftId: string }; candidates: Pipeline["candidates"] }>(h, "localization_prepare_translation_draft", { extractionId: x.sc.extraction.extractionId });
  expect(p.isError, p.text).toBe(false);
  const proposals = p.sc.candidates.map((c, i) => {
    const [key, en] = propose(c.tr, c.context.component, i);
    return { candidateId: c.candidateId, key, en };
  });
  const r = await call<{ draft: { revision: number; status: string } }>(h, "localization_propose_translations", { draftId: p.sc.draft.draftId, expectedRevision: 1, proposals });
  expect(r.sc.draft.status, r.text).toBe("LOCALLY_VALIDATED");
  const plan = await call<{ plan: { planId: string; fingerprint: string; sha256: string }; json: string }>(h, "localization_prepare_payload_plan", { draftId: p.sc.draft.draftId, draftRevision: r.sc.draft.revision, brandIds: options.brandIds ?? ["beymen", "network"], tags: options.tags ?? ["atlas"] });
  expect(plan.isError, plan.text).toBe(false);
  return { scopeId: s.sc.scope.scopeId, profileId: d.sc.profile.profileId, extractionId: x.sc.extraction.extractionId, draftId: p.sc.draft.draftId, revision: r.sc.draft.revision, candidates: p.sc.candidates, plan: plan.sc.plan, json: plan.sc.json };
}

export interface DiffFile {
  path: string;
  bom: boolean;
  eol: string;
  finalNewline: boolean;
  beforeSha256: string;
  afterSha256: string;
  binding: { name: string; source: string } | null;
  replacements: number;
  additions: number;
  edits: Array<{ kind: string; candidateId: string | null; key: string | null; context: string | null; line: number; original: string; replacement: string; insideChangedRange: boolean }>;
  diff: string;
}
export interface DiffResult {
  code?: string;
  message?: string;
  replacementPlan: { replacementPlanId: string; fingerprint: string; eligibility: string; counts: { selected: number; files: number; replacements: number; bindingAdditions: number; blocked: number }; blocked: Array<{ candidateId: string; path: string; reason: string; detail: string; requiredEdit: string | null }>; fileErrors: Array<{ path: string; code: string }>; coverageRestrictions: string[] };
  files: DiffFile[];
  execution: { status: string; gate: { status: string; productionReplacementEnabled: boolean; prerequisites: Array<{ id: string; status: string; detail: string }> } };
  repositoryModified: boolean;
}

export async function prepareDiff(h: H, plan: { planId: string; fingerprint: string }) {
  return call<DiffResult>(h, "localization_prepare_source_diff", { planId: plan.planId, expectedFingerprint: plan.fingerprint });
}

