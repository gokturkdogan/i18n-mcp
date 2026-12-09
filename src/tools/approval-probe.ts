import type { ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { ELICITATION_OUTCOMES, runElicitationProbe, type ElicitFn, type ElicitationProbeResult } from "../diagnostics/elicitation-probe.js";
import { recordElicitation } from "../diagnostics/observations.js";
import { DIAGNOSTIC_NOTICE } from "../diagnostics/brand-fixture.js";
import { guarded, requireValidConfig, textAndStructured, type ToolContext } from "./context.js";

export const APPROVAL_PROBE_TOOL = "localization_probe_approval";

const Output = z.object({
  probeId: z.string(),
  outcome: z.enum(ELICITATION_OUTCOMES),
  confirmValue: z.boolean().nullable(),
  detail: z.string(),
  authorization: z.literal("none"),
  mutationPathExists: z.literal(false),
  note: z.string(),
});

export function elicitFromContext(handlerCtx: ServerContext): ElicitFn {
  return (params, options) => handlerCtx.mcpReq.elicitInput(params, options);
}

export async function performElicitationProbe(
  ctx: ToolContext,
  handlerCtx: ServerContext,
  source: "approval-probe" | "app-probe",
  message: string,
): Promise<ElicitationProbeResult> {
  const config = requireValidConfig(ctx);
  const result = await runElicitationProbe({
    clientCapabilities: ctx.server.server.getClientCapabilities(),
    elicit: elicitFromContext(handlerCtx),
    timeoutMs: config.diagnostics.elicitationTimeoutMs,
    message,
    signal: handlerCtx.mcpReq.signal,
  });
  recordElicitation(ctx.observations, { probeId: result.probeId, source, outcome: result.outcome, at: new Date().toISOString() });
  ctx.logger.info("elicitation probe finished", { source, probeId: result.probeId, outcome: result.outcome });
  return result;
}

export function registerApprovalProbeTool(ctx: ToolContext): void {
  ctx.server.registerTool(
    APPROVAL_PROBE_TOOL,
    {
      title: "Probe host confirmation dialog (elicitation)",
      description:
        "Harmless diagnostic. Asks the MCP client to show a confirmation dialog (form elicitation) and reports the outcome. Nothing is sent or changed regardless of the answer; the result is never an authorization.",
      inputSchema: z.strictObject({}),
      outputSchema: Output,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (_args, handlerCtx) =>
      guarded(ctx, APPROVAL_PROBE_TOOL, async () => {
        const result = await performElicitationProbe(
          ctx,
          handlerCtx,
          "approval-probe",
          `Localization MCP — host confirmation compatibility test.\n${DIAGNOSTIC_NOTICE}\nNo repository file will be changed. Accept, decline or cancel: every answer is harmless.`,
        );
        const structured: z.infer<typeof Output> = {
          ...result,
          mutationPathExists: false,
          note: "Probe results are diagnostic evidence only and are never reusable authorization (COR-004).",
        };
        const text = `Elicitation probe ${result.probeId}: ${result.outcome.toUpperCase()} — ${result.detail}\nNo API request was made and nothing was modified. This result is not an authorization.`;
        return textAndStructured(text, structured);
      }),
  );
}
