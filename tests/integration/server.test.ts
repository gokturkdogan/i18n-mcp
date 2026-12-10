import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { afterEach, describe, expect, it } from "vitest";
import { REVIEW_URI } from "../../src/ui/review-html.js";
import { SERVER_VERSION } from "../../src/version.js";
import { connectHarness, structured } from "../helpers/harness.js";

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
  "localization_open_browser_review",
  "localization_open_review",
  "localization_prepare_operation",
  "localization_prepare_payload_plan",
  "localization_prepare_source_diff",
  "localization_prepare_translation_draft",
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

  it("discovers exactly the expected tools (36): every tool is read-only except the three host-confirmed execution tools", async () => {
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
    expect(meta("localization_open_review").ui).toEqual({ resourceUri: REVIEW_URI, visibility: ["model", "app"] });
    expect(meta("localization_update_review").ui).toEqual({ resourceUri: REVIEW_URI, visibility: ["app"] });
  });

  it("serves the UI resource with the MCP Apps MIME type and records the read as an observation", async () => {
    const h = await connectHarness();
    close = h.close;
    const { resources } = await h.client.listResources();
    expect(resources.find((r) => r.uri === REVIEW_URI)?.mimeType).toBe(RESOURCE_MIME_TYPE);
    const read = await h.client.readResource({ uri: REVIEW_URI });
    const content = read.contents[0] as { mimeType?: string; text?: string };
    expect(content.mimeType).toBe(RESOURCE_MIME_TYPE);
    expect(content.text).toContain("Localization MCP — Review");
    expect(h.observations.appResourceReads).toBe(1);
  });

  it("localization_health reports identity and that every mutation is disabled", async () => {
    const h = await connectHarness();
    close = h.close;
    const result = await h.client.callTool({ name: "localization_health", arguments: {} });
    expect(result.isError).toBeFalsy();
    expect(structured(result)).toMatchObject({
      server: { name: "localization-mcp", version: SERVER_VERSION },
      transport: "stdio",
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
    expect(sc.build).toMatchObject({ version: SERVER_VERSION, staleProcess: false, registeredToolCount: tools.length });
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
    await h.client.readResource({ uri: REVIEW_URI });
    expect(await get()).toBe("observed");
  });

  it("rejects invalid tool input with an error result", async () => {
    const h = await connectHarness();
    close = h.close;
    const bad = await h.client.callTool({ name: "localization_probe_workspace", arguments: { workspacePath: 42 } });
    expect(bad.isError).toBe(true);
    const strict = await h.client.callTool({ name: "localization_health", arguments: { approved: true } });
    expect(strict.isError).toBe(true);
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
    for (const name of ["localization_probe_workspace", "localization_scan_git_scope"]) {
      const result = await h.client.callTool({ name, arguments: {} });
      expect(result.isError).toBe(true);
      expect(structured(result)).toMatchObject({ code: "CONFIG_INVALID" });
    }
  });
});
