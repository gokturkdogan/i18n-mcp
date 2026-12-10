import { z } from "zod";
import { buildCapabilityReport } from "../diagnostics/capabilities.js";
import { WORKSPACE_ENV } from "../workspace/workspace-probe.js";
import { guarded, textAndStructured, type ToolContext } from "./context.js";
import { TOOL_INFO } from "./tool-info.js";

export const CAPABILITIES_TOOL = "localization_get_capabilities";

const Evidence = z.looseObject({
  status: z.enum(["unsupported", "advertised", "observed", "unknown"]),
  advertised: z.boolean().nullable(),
  observed: z.string().nullable(),
  verified: z.literal(false),
  note: z.string(),
});

const CapabilitiesOutput = z.object({
  negotiatedProtocolVersion: z.string().nullable(),
  client: z.object({ name: z.string(), version: z.string() }).nullable(),
  advertisedClientCapabilities: z.record(z.string(), z.unknown()).nullable(),
  serverCapabilities: z.record(z.string(), z.unknown()),
  capabilities: z.object({ elicitation: Evidence, mcpApps: Evidence, roots: Evidence, sampling: Evidence }),
  workspaceContext: z.looseObject({}),
  diagnosticTools: z.array(z.object({ name: z.string(), visibility: z.array(z.string()) })),
  statusLegend: z.record(z.string(), z.string()),
});

export function registerCapabilitiesTool(ctx: ToolContext): void {
  ctx.server.registerTool(
    CAPABILITIES_TOOL,
    {
      title: "Localization MCP host capabilities",
      description:
        "Read-only. Reports the negotiated MCP protocol version, the client's advertised capabilities and what this server has actually observed (elicitation, MCP Apps, roots, workspace context). Never reports a capability as verified.",
      inputSchema: z.strictObject({}),
      outputSchema: CapabilitiesOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    () =>
      guarded(ctx, CAPABILITIES_TOOL, () => {
        const low = ctx.server.server;
        const report = buildCapabilityReport({
          protocolVersion: low.getNegotiatedProtocolVersion(),
          clientInfo: low.getClientVersion(),
          clientCapabilities: low.getClientCapabilities(),
          serverCapabilities: { tools: {}, resources: {} },
          observations: ctx.observations,
          workspaceEnvValue: ctx.env[WORKSPACE_ENV],
          tools: TOOL_INFO,
        });
        const c = report.capabilities;
        const text = [
          `Protocol: ${report.negotiatedProtocolVersion ?? "unknown"} · Client: ${report.client ? `${report.client.name} ${report.client.version}` : "unknown"}`,
          `Elicitation: ${c.elicitation.status} (form=${String(c.elicitation.modes.form)}, url=${String(c.elicitation.modes.url)})`,
          `MCP Apps: ${c.mcpApps.status}${c.mcpApps.observed ? ` — ${c.mcpApps.observed}` : ""}`,
          `Roots: ${c.roots.status}${c.roots.observed ? ` — ${c.roots.observed}` : ""}`,
          `Workspace env ${WORKSPACE_ENV}: ${report.workspaceContext.environmentVariable.present ? (report.workspaceContext.environmentVariable.uninterpolatedPlaceholder ? "present but NOT interpolated" : "present") : "absent"}`,
          "No capability is marked verified by the server; verification is a manual test in Cursor (docs/MANUAL_SMOKE_TEST.md).",
        ].join("\n");
        return Promise.resolve(textAndStructured(text, report as unknown as Record<string, unknown>));
      }),
  );
}
