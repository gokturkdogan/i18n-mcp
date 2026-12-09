import { afterEach, describe, expect, it } from "vitest";
import { createGitRunner } from "../../src/git/git-runner.js";
import { connectHarness, structured } from "../helpers/harness.js";
import { fixtureRepo, isolatedGitHome, snapshotRepo } from "../helpers/temp-repo.js";
import { blockedAttempts } from "../setup/network-guard.js";
import { TOOL_INFO } from "../../src/tools/tool-info.js";

/** MCP-level tests of the synthetic payload export demo (PHASE 03.1, MCP_TOOL_CONTRACTS §0c). */

const DEFAULT_ENDPOINT = "http://test.internal.api.beymen.com/localization-api/api/Localization/bulkupsert";
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

type H = Awaited<ReturnType<typeof connectHarness>>;
type Update = {
  revision: number;
  preview: { ready: boolean; json: string | null; sha256: string | null; payload: Array<{ tag: string[]; tenantId: number; storeId: number }> | null; counts: Record<string, number>; issues: string[]; tagErrors: Array<{ reason: string }> };
  endpoint: { syntax: { status: string; reasons?: string[] }; locallyAllowlisted: boolean; approvedForLiveExecution: boolean; networkActivity: string };
  plan: { fingerprint: string; approvalImpact: string };
  directSubmission: { enabled: boolean };
  apiRequestSent: boolean;
  repositoryModified: boolean;
};

async function harness(config: Record<string, unknown> = {}): Promise<H> {
  const h = await connectHarness({ config });
  cleanups.push(h.close);
  return h;
}

async function open(h: H, args: Record<string, unknown> = {}) {
  const r = await h.client.callTool({ name: "localization_open_payload_demo", arguments: args });
  expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
  return { text: (r.content as Array<{ text: string }>)[0]?.text ?? "", sc: structured(r) as { demoSessionId: string; brands: unknown[]; entries: Array<{ key: string }>; defaults: { tags: string[]; endpoint: string }; preview: Update["preview"] | null } };
}

function updater(h: H, demoSessionId: string) {
  let revision = 0;
  const base = { selectedBrandIds: [] as string[], selectedEntryKeys: ["diagnosticDiscoverKey", "diagnosticFreeShippingKey"], tags: ["atlas"], endpoint: DEFAULT_ENDPOINT, workflowMode: "MANUAL_EXPORT" };
  return async (patch: Record<string, unknown>, rev?: number) => {
    revision = rev ?? revision + 1;
    const r = await h.client.callTool({ name: "localization_payload_demo_update", arguments: { demoSessionId, revision, ...base, ...patch } });
    return { isError: r.isError === true, sc: structured(r) as Update & { code?: string } };
  };
}

describe("PHASE 03.1 payload export demo tools", () => {
  it("opens with synthetic state only; no brand selected; default tag and exact default endpoint", async () => {
    const h = await harness();
    const { text, sc } = await open(h);
    expect(sc).toMatchObject({ defaults: { tags: ["atlas"], endpoint: DEFAULT_ENDPOINT }, preview: null });
    expect(sc.brands).toHaveLength(5);
    expect(sc.entries.map((e) => e.key)).toEqual(["diagnosticDiscoverKey", "diagnosticFreeShippingKey"]);
    expect(text).toContain("DIAGNOSTIC ONLY — NO API REQUESTS OR SOURCE MODIFICATIONS.");
    expect(text).toMatch(/\[localization-mcp payload-demo-session [0-9a-f-]{36}\]/);
    const update = updater(h, sc.demoSessionId);
    const first = (await update({})).sc;
    expect(first.preview).toMatchObject({ ready: false, json: null });
    expect(first.preview.issues.join(" ")).toMatch(/NO_BRANDS/);
  });

  it("text-mode export for hosts without MCP Apps: exact JSON array with multiple tags and two brands", async () => {
    const h = await harness();
    const { text, sc } = await open(h, { selectedBrandIds: ["network", "beymen"], tags: ["atlas", "cop_locales"] });
    expect(sc.preview?.counts).toMatchObject({ logicalKeys: 2, brands: 2, records: 4, languageValues: 8, tags: 2 });
    const json = sc.preview?.json as string;
    expect(text).toContain(json);
    const parsed = JSON.parse(json) as Array<Record<string, unknown>>;
    expect(parsed[0]).toEqual({ key: "diagnosticDiscoverKey", storeId: 1, tenantId: 1, lastModifiedId: 0, tag: ["atlas", "cop_locales"], values: [{ value: "Keşfet", languageCode: "tr" }, { value: "Discover", languageCode: "en" }] });
    expect(parsed.map((p) => `${p.tenantId as number}/${p.storeId as number}`)).toEqual(["1/1", "2/3", "1/1", "2/3"]);
  });

  it("regenerates on brand/tag/entry changes; endpoint edits leave the body identical but invalidate the plan", async () => {
    const h = await harness();
    const { sc } = await open(h);
    const update = updater(h, sc.demoSessionId);
    const a = (await update({ selectedBrandIds: ["beymen", "divarese"] })).sc;
    expect(a.preview).toMatchObject({ ready: true, counts: { logicalKeys: 2, brands: 2, records: 4, languageValues: 8 } });
    expect(a.preview.payload?.map((p) => `${p.tenantId}/${p.storeId}`)).toEqual(["1/1", "2/1", "1/1", "2/1"]);
    expect(a.plan.approvalImpact).toBe("NO_PRIOR_PLAN");
    const same = (await update({ selectedBrandIds: ["beymen", "divarese"] })).sc;
    expect(same.plan.approvalImpact).toBe("UNCHANGED");
    const tagged = (await update({ selectedBrandIds: ["beymen", "divarese"], tags: ["atlas", "cop_locales"] })).sc;
    expect(tagged.preview.payload?.every((p) => p.tag.join() === "atlas,cop_locales")).toBe(true);
    expect(tagged.plan.approvalImpact).toBe("INVALIDATED");
    const direct = (await update({ selectedBrandIds: ["beymen", "divarese"], tags: ["atlas", "cop_locales"], workflowMode: "DIRECT_API_SUBMISSION" })).sc;
    const moved = (await update({ selectedBrandIds: ["beymen", "divarese"], tags: ["atlas", "cop_locales"], workflowMode: "DIRECT_API_SUBMISSION", endpoint: "https://other.example.invalid/api" })).sc;
    expect(moved.preview.sha256).toBe(direct.preview.sha256);
    expect(moved.preview.json).toBe(direct.preview.json);
    expect(moved.plan.approvalImpact).toBe("INVALIDATED");
    const one = (await update({ selectedBrandIds: ["beymen"], selectedEntryKeys: ["diagnosticDiscoverKey"] })).sc;
    expect(one.preview.counts).toMatchObject({ records: 1, languageValues: 2 });
  });

  it("endpoint validation: empty allowed for manual export, invalid rejected, syntax never authorizes, allowlist is compiled-in", async () => {
    const custom = "https://localization.example.invalid/api/Localization/bulkupsert";
    const h = await harness();
    const { sc } = await open(h);
    const update = updater(h, sc.demoSessionId);
    const empty = (await update({ selectedBrandIds: ["beymen"], endpoint: "" })).sc;
    expect(empty).toMatchObject({ preview: { ready: true }, endpoint: { syntax: { status: "EMPTY" }, approvedForLiveExecution: false } });
    for (const bad of ["ftp://x/y", "http://u:p@h/x", "http://h/x#f", "not a url"]) {
      const r = (await update({ selectedBrandIds: ["beymen"], endpoint: bad })).sc;
      expect(r.endpoint.syntax.status, bad).toBe("INVALID");
      expect(r.preview.ready).toBe(true); // the JSON body does not depend on the endpoint
    }
    expect((await update({ endpoint: DEFAULT_ENDPOINT })).sc.endpoint).toMatchObject({ locallyAllowlisted: true, approvedForLiveExecution: false });
    expect((await update({ endpoint: custom })).sc.endpoint).toMatchObject({ syntax: { status: "VALID_SYNTAX" }, locallyAllowlisted: false, approvedForLiveExecution: false, networkActivity: "none" });
    // No configuration path can extend the allowlist in PHASE 03.1 (strict config schema rejects the attempt).
    const bad = await connectHarness({ config: { api: { allowedEndpoints: [custom] } } }).catch((e: unknown) => e);
    expect(bad).toBeInstanceOf(Error);
  });

  it("direct submission stays disabled; nothing is sent; tag errors are reported, not repaired", async () => {
    const h = await harness();
    const { sc } = await open(h);
    const update = updater(h, sc.demoSessionId);
    const r = (await update({ selectedBrandIds: ["beymen"], tags: ["atlas,cop_locales", "ok"], workflowMode: "DIRECT_API_SUBMISSION" })).sc;
    expect(r).toMatchObject({ directSubmission: { enabled: false }, apiRequestSent: false, repositoryModified: false, preview: { ready: false } });
    expect(r.preview.tagErrors).toEqual([{ fragment: "atlas,cop_locales", reason: "CONTAINS_SEPARATOR" }]);
    expect(blockedAttempts).toEqual([]);
  });

  it("rejects stale revisions and unknown/foreign sessions; sessions are isolated", async () => {
    const h = await harness();
    const a = (await open(h)).sc;
    const b = (await open(h)).sc;
    const ua = updater(h, a.demoSessionId);
    const ub = updater(h, b.demoSessionId);
    await ua({ selectedBrandIds: ["beymen"], tags: ["only_a"] }, 5);
    expect(await ua({ selectedBrandIds: ["network"] }, 5)).toMatchObject({ isError: true, sc: { code: "STALE_REVISION" } });
    expect(await ua({ selectedBrandIds: ["network"] }, 3)).toMatchObject({ isError: true, sc: { code: "STALE_REVISION" } });
    const rb = (await ub({ selectedBrandIds: ["beymen"] }, 1)).sc;
    expect(rb.preview.payload?.[0]?.tag).toEqual(["atlas"]); // A's tags never leak into B
    const unknown = await h.client.callTool({ name: "localization_payload_demo_update", arguments: { demoSessionId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", revision: 1, selectedBrandIds: [], selectedEntryKeys: [], tags: [], endpoint: "", workflowMode: "MANUAL_EXPORT" } });
    expect(structured(unknown)).toMatchObject({ code: "PROBE_SESSION_NOT_FOUND" });
    const foreignEntry = await h.client.callTool({ name: "localization_payload_demo_update", arguments: { demoSessionId: a.demoSessionId, revision: 9, selectedBrandIds: ["beymen"], selectedEntryKeys: ["realKey"], tags: ["atlas"], endpoint: "", workflowMode: "MANUAL_EXPORT" } });
    expect(structured(foreignEntry)).toMatchObject({ code: "INVALID_INPUT" });
  });

  it("tool surface: update is app-only; no generic HTTP/request tool exists; resource served without data", async () => {
    const h = await harness();
    const { tools } = await h.client.listTools();
    const meta = (n: string) => (tools.find((t) => t.name === n)?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility;
    expect(meta("localization_open_payload_demo")).toEqual(["model", "app"]);
    expect(meta("localization_payload_demo_update")).toEqual(["app"]);
    for (const t of tools) {
      expect(t.name).not.toMatch(/http|request|fetch|send|post|upload|submit/i);
      const props = Object.keys((t.inputSchema as { properties?: Record<string, unknown> }).properties ?? {});
      // PHASE 06/07: the payload plan and the review take an optional endpoint to ASSESS (syntax, allowlist); they execute nothing. No other
      // tool may take a URL, host or header, and no tool has a request-like name (checked above).
      expect(props.filter((p) => /url|endpoint|host|header/i.test(p)), t.name).toEqual(["localization_payload_demo_update", "localization_prepare_payload_plan", "localization_update_review"].includes(t.name) ? ["endpoint"] : []);
    }
    const res = await h.client.readResource({ uri: "ui://localization-mcp/payload-export-demo" });
    const html = (res.contents[0] as { text: string }).text;
    expect(html).toContain("DIAGNOSTIC ONLY — NO API REQUESTS OR SOURCE MODIFICATIONS.");
    expect(html).not.toContain("Keşfet");
  });

  it("does not touch repositories or Git scopes and makes no network request", async () => {
    const git = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() } });
    const h = await connectHarness({ git });
    cleanups.push(h.close);
    const repo = fixtureRepo({ "a.html": "<p>x</p>\n" });
    cleanups.push(repo.cleanup);
    repo.write("a.html", "<p>y</p>\n");
    const scan = structured(await h.client.callTool({ name: "localization_scan_git_scope", arguments: { workspacePath: repo.root, useRoots: false } })) as { scope: { scopeId: string } };
    const before = snapshotRepo(repo.root);
    const { sc } = await open(h, { selectedBrandIds: ["beymen"] });
    const update = updater(h, sc.demoSessionId);
    await update({ selectedBrandIds: ["beymen", "network"], tags: ["atlas", "x"], workflowMode: "DIRECT_API_SUBMISSION" });
    expect(snapshotRepo(repo.root)).toEqual(before);
    expect(structured(await h.client.callTool({ name: "localization_validate_git_scope", arguments: { scopeId: scan.scope.scopeId } }))).toMatchObject({ status: "VALID" });
    expect(structured(await h.client.callTool({ name: "localization_health", arguments: {} }))).toMatchObject({ mutations: { localizationApi: "disabled", sourceReplacement: "disabled", gitMutation: "disabled" }, build: { registeredToolCount: TOOL_INFO.length } });
    expect(blockedAttempts).toEqual([]);
  });
});
