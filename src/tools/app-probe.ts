import { randomUUID } from "node:crypto";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { DIAGNOSTIC_BRAND_IDS, DIAGNOSTIC_BRANDS, DIAGNOSTIC_NOTICE, SYNTHETIC_TRANSLATION } from "../diagnostics/brand-fixture.js";
import { APP_PROBE_URI, buildAppProbeHtml } from "../ui/app-probe-html.js";
import { buildSyntheticPayload } from "../ui/probe-logic.js";
import { performElicitationProbe } from "./approval-probe.js";
import { guarded, requireValidConfig, textAndStructured, type ToolContext } from "./context.js";

export const APP_PROBE_TOOL = "localization_probe_app";
export const APP_PROBE_ACTION_TOOL = "localization_probe_app_action";

const ActionInput = z.object({
  selectedBrandIds: z
    .array(z.enum(DIAGNOSTIC_BRAND_IDS))
    .max(DIAGNOSTIC_BRANDS.length)
    .refine((ids) => new Set(ids).size === ids.length, "brand IDs must be unique"),
  requestConfirmation: z.boolean().default(false),
});

let cachedHtml: string | undefined;

export function registerAppProbe(ctx: ToolContext): void {
  registerAppResource(
    ctx.server,
    "Localization MCP compatibility probe",
    APP_PROBE_URI,
    {
      description: "PHASE 01 diagnostic MCP App with synthetic data only. Makes no network requests.",
      _meta: { ui: { prefersBorder: true } },
    },
    () => {
      ctx.observations.appResourceReads += 1;
      ctx.observations.lastAppResourceReadAt = new Date().toISOString();
      ctx.logger.info("app probe resource read", { uri: APP_PROBE_URI, reads: ctx.observations.appResourceReads });
      cachedHtml ??= buildAppProbeHtml();
      return { contents: [{ uri: APP_PROBE_URI, mimeType: RESOURCE_MIME_TYPE, text: cachedHtml }] };
    },
  );

  registerAppTool(
    ctx.server,
    APP_PROBE_TOOL,
    {
      title: "Open MCP Apps compatibility probe",
      description:
        "Harmless diagnostic. Opens an interactive MCP App (brand checkboxes, Select All, synthetic request preview) to test whether the host renders MCP Apps. Synthetic data only; no API request; nothing is modified.",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: APP_PROBE_URI, visibility: ["model", "app"] } },
    },
    () =>
      guarded(ctx, APP_PROBE_TOOL, () => {
        requireValidConfig(ctx);
        const structured = {
          kind: "localization-mcp/app-probe",
          diagnosticOnly: true,
          notice: DIAGNOSTIC_NOTICE,
          resourceUri: APP_PROBE_URI,
          brands: DIAGNOSTIC_BRANDS,
          syntheticTranslation: SYNTHETIC_TRANSLATION,
        };
        const text = [
          "Localization MCP — Compatibility Test (diagnostic only, synthetic data, no API requests).",
          `If the host supports MCP Apps, an interactive view from ${APP_PROBE_URI} should now be visible.`,
          "If only this text is visible, the host did not render the MCP App. Report that observation.",
        ].join("\n");
        return Promise.resolve(textAndStructured(text, structured));
      }),
  );

  registerAppTool(
    ctx.server,
    APP_PROBE_ACTION_TOOL,
    {
      title: "Compatibility probe action (app-only)",
      description:
        "App-only diagnostic used by the compatibility probe view. Echoes the selection with a synthetic payload; optionally asks the host for a harmless confirmation dialog. Never sends API requests or modifies files.",
      inputSchema: ActionInput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      _meta: { ui: { resourceUri: APP_PROBE_URI, visibility: ["app"] } },
    },
    (args, handlerCtx) =>
      guarded(ctx, APP_PROBE_ACTION_TOOL, async () => {
        requireValidConfig(ctx);
        ctx.observations.appActionCalls += 1;
        ctx.observations.lastAppActionAt = new Date().toISOString();
        const selectedBrands = DIAGNOSTIC_BRANDS.filter((b) => args.selectedBrandIds.includes(b.id));
        const payload = buildSyntheticPayload(DIAGNOSTIC_BRANDS, args.selectedBrandIds, SYNTHETIC_TRANSLATION);
        const confirmation = args.requestConfirmation
          ? await performElicitationProbe(
              ctx,
              handlerCtx,
              "app-probe",
              `Localization MCP — compatibility test confirmation.\n${DIAGNOSTIC_NOTICE}\nSynthetic brands selected: ${selectedBrands.map((b) => b.displayName).join(", ") || "none"}.`,
            )
          : { outcome: "not-requested" as const };
        const structured = {
          kind: "localization-mcp/app-probe-action",
          probeId: randomUUID(),
          receivedAt: new Date().toISOString(),
          diagnosticOnly: true,
          notice: DIAGNOSTIC_NOTICE,
          selectedBrands,
          counts: { brands: selectedBrands.length, keys: 1, records: payload.length, languageValues: payload.length * 2 },
          syntheticPayload: payload,
          confirmation,
          apiRequestSent: false,
          repositoryModified: false,
          callerOrigin: "unverified — the server cannot prove this call came from the view or from a human",
        };
        const text = `Compatibility probe action: ${selectedBrands.length} synthetic brand(s), ${payload.length} synthetic record(s). No API request sent. Confirmation: ${confirmation.outcome}.`;
        return textAndStructured(text, structured);
      }),
  );
}
