import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { afterEach, describe, expect, it } from "vitest";
import { APP_PROBE_URI } from "../../src/ui/app-probe-html.js";
import { CURRENT_PHASE, SERVER_VERSION } from "../../src/version.js";
import { connectHarness, structured } from "../helpers/harness.js";

// PHASE 01.1 added localization_probe_app_state (FIX-001); PHASE 02 added the four read-only Git scope tools;
// PHASE 03 added the four read-only repository intelligence tools; PHASE 03.1 the synthetic payload export demo (2);
// PHASE 04 the four read-only extraction tools; PHASE 08 the three read-only source diff tools; PHASE 09 four operation tools.
const EXPECTED_TOOLS = [
  "localization_check_existing_keys",
  "localization_confirm_review",
  "localization_discover_repository",
  "localization_execute_api_submission",
  "localization_execute_source_replacement",
  "localization_extract_static_texts",
  "localization_get_capabilities",
  "localization_get_extraction",
  "localization_get_git_scope",
  "localization_get_operation_payload",
  "localization_get_operation_status",
  "localization_get_payload_plan",
  "localization_get_repository_profile",
  "localization_get_source_diff",
  "localization_get_translation_draft",
  "localization_health",
  "localization_inspect_recovery",
  "localization_narrow_extraction",
  "localization_narrow_git_scope",
  "localization_open_payload_demo",
  "localization_open_review",
  "localization_payload_demo_update",
  "localization_prepare_operation",
  "localization_prepare_payload_plan",
  "localization_prepare_source_diff",
  "localization_prepare_translation_draft",
  "localization_probe_app",
  "localization_probe_app_action",
  "localization_probe_app_state",
  "localization_probe_approval",
  "localization_probe_workspace",
  "localization_propose_translations",
  "localization_record_manual_response",
  "localization_scan_git_scope",
  "localization_update_review",
  "localization_validate_extraction",
  "localization_validate_git_scope",
  "localization_validate_payload_plan",
  "localization_validate_repository_profile",
  "localization_validate_source_diff",
  "localization_validate_translation_draft",
];

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

describe("MCP server foundation (in-process test client)", () => {
  it("initializes and negotiates the latest protocol version shared with Cursor's client", async () => {
    const h = await connectHarness();
    close = h.close;
    expect(h.client.getServerVersion()).toMatchObject({ name: "localization-mcp", version: SERVER_VERSION });
    expect(h.server.server.getNegotiatedProtocolVersion()).toBe("2025-11-25");
    expect(h.client.getServerCapabilities()).toMatchObject({ tools: {}, resources: {} });
  });

  it("discovers exactly the expected tools (41): every tool is read-only except the three host-confirmed execution tools", async () => {
    const h = await connectHarness();
    close = h.close;
    const { tools } = await h.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(EXPECTED_TOOLS);
    const EXECUTION = ["localization_execute_api_submission", "localization_execute_source_replacement", "localization_record_manual_response"];
    for (const tool of tools) {
      if (EXECUTION.includes(tool.name)) {
        expect(tool.annotations?.readOnlyHint, tool.name).toBe(false);
        continue;
      }
      expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
      expect(tool.annotations?.destructiveHint, tool.name).toBe(false);
    }
    expect(tools.find((t) => t.name === "localization_execute_api_submission")?.annotations?.destructiveHint).toBe(true);
    expect(tools.find((t) => t.name === "localization_execute_source_replacement")?.annotations?.destructiveHint).toBe(true);
  });

  it("configures MCP Apps metadata: UI resource link and app-only visibility", async () => {
    const h = await connectHarness();
    close = h.close;
    const { tools } = await h.client.listTools();
    const meta = (name: string) => (tools.find((t) => t.name === name)?._meta ?? {}) as { ui?: { resourceUri?: string; visibility?: string[] } };
    expect(meta("localization_probe_app").ui).toEqual({ resourceUri: APP_PROBE_URI, visibility: ["model", "app"] });
    expect(meta("localization_probe_app_action").ui).toEqual({ resourceUri: APP_PROBE_URI, visibility: ["app"] });
    expect(meta("localization_probe_app_state").ui).toEqual({ resourceUri: APP_PROBE_URI, visibility: ["app"] });
  });

  it("serves the UI resource with the MCP Apps MIME type and records the read as an observation", async () => {
    const h = await connectHarness();
    close = h.close;
    const { resources } = await h.client.listResources();
    expect(resources.find((r) => r.uri === APP_PROBE_URI)?.mimeType).toBe(RESOURCE_MIME_TYPE);
    const read = await h.client.readResource({ uri: APP_PROBE_URI });
    const content = read.contents[0] as { mimeType?: string; text?: string };
    expect(content.mimeType).toBe(RESOURCE_MIME_TYPE);
    expect(content.text).toContain("Localization MCP — Compatibility Test");
    expect(h.observations.appResourceReads).toBe(1);
  });

  it("localization_health reports identity, phase and that every mutation is disabled", async () => {
    const h = await connectHarness();
    close = h.close;
    const result = await h.client.callTool({ name: "localization_health", arguments: {} });
    expect(result.isError).toBeFalsy();
    expect(structured(result)).toMatchObject({
      server: { name: "localization-mcp", version: SERVER_VERSION },
      transport: "stdio",
      phase: CURRENT_PHASE,
      readiness: "ready",
      mutations: { localizationApi: "disabled", sourceReplacement: "disabled", gitMutation: "disabled" },
      apiConnectivity: { status: "not-checked" },
    });
  });

  it("localization_health reports runtime build identity consistent with the registered tool list", async () => {
    const h = await connectHarness();
    close = h.close;
    const { tools } = await h.client.listTools();
    const sc = structured(await h.client.callTool({ name: "localization_health", arguments: {} }));
    expect(sc.build).toMatchObject({ version: SERVER_VERSION, phase: CURRENT_PHASE, staleProcess: false, registeredToolCount: tools.length });
    expect((sc.build as { buildId: string }).buildId).toMatch(/^[0-9a-f]{12}$/);
  });

  it("localization_get_capabilities distinguishes advertised from observed and never claims verification", async () => {
    const h = await connectHarness({ clientCapabilities: { elicitation: { form: {} }, roots: { listChanged: false } } });
    close = h.close;
    const report = structured(await h.client.callTool({ name: "localization_get_capabilities", arguments: {} })) as {
      negotiatedProtocolVersion: string;
      client: { name: string };
      capabilities: Record<string, { status: string; verified: boolean }>;
    };
    expect(report.negotiatedProtocolVersion).toBe("2025-11-25");
    expect(report.client.name).toBe("test-client");
    expect(report.capabilities.elicitation?.status).toBe("advertised");
    expect(report.capabilities.roots?.status).toBe("advertised");
    expect(report.capabilities.mcpApps?.status).toBe("unsupported");
    for (const cap of Object.values(report.capabilities)) expect(cap.verified).toBe(false);
  });

  it("reports MCP Apps as advertised when the client declares the extension, observed after a resource read", async () => {
    const h = await connectHarness({
      clientCapabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [RESOURCE_MIME_TYPE] } } },
    });
    close = h.close;
    const get = async () =>
      (structured(await h.client.callTool({ name: "localization_get_capabilities", arguments: {} })) as { capabilities: { mcpApps: { status: string } } })
        .capabilities.mcpApps.status;
    expect(await get()).toBe("advertised");
    await h.client.readResource({ uri: APP_PROBE_URI });
    expect(await get()).toBe("observed");
  });

  it("rejects invalid tool input with an error result", async () => {
    const h = await connectHarness();
    close = h.close;
    const bad = await h.client.callTool({ name: "localization_probe_workspace", arguments: { workspacePath: 42 } });
    expect(bad.isError).toBe(true);
    const { probeSessionId } = structured(await h.client.callTool({ name: "localization_probe_app", arguments: {} }));
    const badBrand = await h.client.callTool({ name: "localization_probe_app_action", arguments: { probeSessionId, selectedBrandIds: ["acme"] } });
    expect(badBrand.isError).toBe(true);
    const dup = await h.client.callTool({ name: "localization_probe_app_action", arguments: { probeSessionId, selectedBrandIds: ["beymen", "beymen"] } });
    expect(dup.isError).toBe(true);
    const noSession = await h.client.callTool({ name: "localization_probe_app_action", arguments: { selectedBrandIds: ["beymen"] } });
    expect(noSession.isError).toBe(true);
  });

  it("app probe tools return structured synthetic data and never send anything", async () => {
    const h = await connectHarness();
    close = h.close;
    const open = structured(await h.client.callTool({ name: "localization_probe_app", arguments: {} }));
    expect(open).toMatchObject({ kind: "localization-mcp/app-probe", diagnosticOnly: true });
    const probeSessionId = open.probeSessionId as string;
    const action = structured(
      await h.client.callTool({ name: "localization_probe_app_action", arguments: { probeSessionId, selectedBrandIds: ["beymen", "divarese"] } }),
    ) as Record<string, unknown> & { counts: Record<string, number>; syntheticPayload: Array<{ tenantId: number; storeId: number }> };
    expect(action).toMatchObject({ kind: "localization-mcp/app-probe-action", apiRequestSent: false, repositoryModified: false, confirmation: { outcome: "not-requested" } });
    expect(action.counts).toEqual({ brands: 2, keys: 1, records: 2, languageValues: 4 });
    expect(action.syntheticPayload.map((r) => `${r.tenantId}/${r.storeId}`)).toEqual(["1/1", "2/1"]);
    expect(h.observations.appActionCalls).toBe(1);
  });

  it("fails closed when configuration is invalid, while health still reports the problem", async () => {
    const h = await connectHarness({
      loadedConfig: { ok: false, configPath: "/x/config.json", error: { code: "CONFIG_INVALID", message: "Configuration failed validation.", issues: ["api.mode: invalid"] } },
    });
    close = h.close;
    expect(structured(await h.client.callTool({ name: "localization_health", arguments: {} }))).toMatchObject({
      readiness: "degraded",
      configuration: { status: "invalid" },
    });
    for (const name of ["localization_probe_workspace", "localization_probe_approval", "localization_probe_app"]) {
      const result = await h.client.callTool({ name, arguments: {} });
      expect(result.isError).toBe(true);
      expect(structured(result)).toMatchObject({ code: "CONFIG_INVALID" });
    }
  });
});
