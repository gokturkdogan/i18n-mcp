import { randomUUID } from "node:crypto";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { DIAGNOSTIC_BRAND_IDS, DIAGNOSTIC_BRANDS, DIAGNOSTIC_NOTICE, SYNTHETIC_TRANSLATION } from "../diagnostics/brand-fixture.js";
import { ELICITATION_OUTCOMES } from "../diagnostics/elicitation-probe.js";
import type { ProbeSession } from "../diagnostics/probe-sessions.js";
import { STARTUP_BUILD } from "../build-info.js";
import { LocalizationMcpError } from "../errors.js";
import { CURRENT_PHASE, SERVER_VERSION } from "../version.js";
import { APP_PROBE_URI, buildAppProbeHtml } from "../ui/app-probe-html.js";
import { buildBulkUpsertPayload } from "../payload/builder.js";
import { tagLimits } from "../payload/tags.js";
import { performElicitationProbe } from "./approval-probe.js";
import { guarded, requireValidConfig, textAndStructured, type ToolContext } from "./context.js";

export const APP_PROBE_TOOL = "localization_probe_app";
export const APP_PROBE_STATE_TOOL = "localization_probe_app_state";
export const APP_PROBE_ACTION_TOOL = "localization_probe_app_action";

/** Server-written marker that lets a view recover its session ID from text-only tool results (FIX-001). */
export function probeSessionMarker(id: string): string {
  return `[localization-mcp probe-session ${id}]`;
}

const BrandSchema = z.object({ id: z.string(), displayName: z.string(), tenantId: z.int(), storeId: z.int() });
const TranslationSchema = z.object({ key: z.string(), tr: z.string(), en: z.string() });

const ProbeStateOutput = z.object({
  kind: z.literal("localization-mcp/app-probe"),
  diagnosticOnly: z.literal(true),
  notice: z.string(),
  probeSessionId: z.string(),
  expiresAt: z.string(),
  resourceUri: z.string(),
  brands: z.array(BrandSchema),
  syntheticTranslation: TranslationSchema,
  build: z.object({ version: z.string(), phase: z.string(), buildId: z.string() }),
});

const SessionIdInput = z.string().min(1).max(64).describe("probeSessionId from the localization_probe_app result of THIS view.");

const StateInput = z.strictObject({ probeSessionId: SessionIdInput });

const ActionInput = z.strictObject({
  probeSessionId: SessionIdInput,
  selectedBrandIds: z
    .array(z.enum(DIAGNOSTIC_BRAND_IDS))
    .max(DIAGNOSTIC_BRANDS.length)
    .refine((ids) => new Set(ids).size === ids.length, "brand IDs must be unique"),
  requestConfirmation: z.boolean().default(false),
});

const ActionOutput = z.object({
  kind: z.literal("localization-mcp/app-probe-action"),
  probeSessionId: z.string(),
  probeId: z.string(),
  receivedAt: z.string(),
  diagnosticOnly: z.literal(true),
  notice: z.string(),
  selectedBrands: z.array(BrandSchema),
  counts: z.object({ brands: z.int(), keys: z.int(), records: z.int(), languageValues: z.int() }),
  syntheticPayload: z.array(
    z.object({
      key: z.string(),
      storeId: z.int(),
      tenantId: z.int(),
      lastModifiedId: z.int(),
      tag: z.array(z.string()),
      values: z.array(z.object({ value: z.string(), languageCode: z.string() })),
    }),
  ),
  confirmation: z.object({ outcome: z.enum([...ELICITATION_OUTCOMES, "not-requested"]) }).loose(),
  apiRequestSent: z.literal(false),
  repositoryModified: z.literal(false),
  callerOrigin: z.string(),
});

let cachedHtml: string | undefined;

function stateFor(session: ProbeSession): z.infer<typeof ProbeStateOutput> {
  return {
    kind: "localization-mcp/app-probe",
    diagnosticOnly: true,
    notice: DIAGNOSTIC_NOTICE,
    probeSessionId: session.id,
    expiresAt: new Date(session.expiresAt).toISOString(),
    resourceUri: APP_PROBE_URI,
    brands: DIAGNOSTIC_BRANDS.map((b) => ({ ...b })),
    syntheticTranslation: { ...SYNTHETIC_TRANSLATION },
    build: { version: SERVER_VERSION, phase: CURRENT_PHASE, buildId: STARTUP_BUILD.buildId },
  };
}

/** Resolves a probe session or fails closed. A session ID is correlation, never authorization. */
function requireSession(ctx: ToolContext, id: string): ProbeSession {
  const found = ctx.probeSessions.lookup(id);
  if (!found.ok) {
    throw new LocalizationMcpError("PROBE_SESSION_NOT_FOUND", `Probe session is ${found.reason}. Open a new probe with localization_probe_app.`, {
      details: { reason: found.reason },
    });
  }
  return found.session;
}

export function registerAppProbe(ctx: ToolContext): void {
  registerAppResource(
    ctx.server,
    "Localization MCP compatibility probe",
    APP_PROBE_URI,
    {
      description: "Diagnostic MCP App with synthetic data only. Makes no network requests.",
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
      inputSchema: z.strictObject({}),
      outputSchema: ProbeStateOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      _meta: { ui: { resourceUri: APP_PROBE_URI, visibility: ["model", "app"] } },
    },
    () =>
      guarded(ctx, APP_PROBE_TOOL, () => {
        requireValidConfig(ctx);
        const session = ctx.probeSessions.create();
        const text = [
          "Localization MCP — Compatibility Test (diagnostic only, synthetic data, no API requests).",
          `If the host supports MCP Apps, an interactive view from ${APP_PROBE_URI} should now be visible.`,
          "If only this text is visible, the host did not render the MCP App. Report that observation.",
          probeSessionMarker(session.id),
        ].join("\n");
        return Promise.resolve(textAndStructured(text, stateFor(session)));
      }),
  );

  registerAppTool(
    ctx.server,
    APP_PROBE_STATE_TOOL,
    {
      title: "Compatibility probe state (app-only)",
      description:
        "App-only, read-only diagnostic. Returns the synthetic state of ONE probe session identified by the probeSessionId its own view received. No 'latest session' lookup; unknown, expired or malformed IDs fail closed.",
      inputSchema: StateInput,
      outputSchema: ProbeStateOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: APP_PROBE_URI, visibility: ["app"] } },
    },
    (args) =>
      guarded(ctx, APP_PROBE_STATE_TOOL, () => {
        requireValidConfig(ctx);
        const session = requireSession(ctx, args.probeSessionId);
        session.stateFetches += 1;
        ctx.observations.appStateFetches += 1;
        return Promise.resolve(textAndStructured(`Probe session state returned (${DIAGNOSTIC_BRANDS.length} synthetic brands).`, stateFor(session)));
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
      outputSchema: ActionOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      _meta: { ui: { resourceUri: APP_PROBE_URI, visibility: ["app"] } },
    },
    (args, handlerCtx) =>
      guarded(ctx, APP_PROBE_ACTION_TOOL, async () => {
        requireValidConfig(ctx);
        const session = requireSession(ctx, args.probeSessionId);
        session.actions += 1;
        ctx.observations.appActionCalls += 1;
        ctx.observations.lastAppActionAt = new Date().toISOString();
        const selectedBrands = DIAGNOSTIC_BRANDS.filter((b) => args.selectedBrandIds.includes(b.id)).map((b) => ({ ...b }));
        // Server side uses the single payload builder (PHASE 03.1); an empty selection yields an empty synthetic body.
        const built = args.selectedBrandIds.length === 0 ? null : buildBulkUpsertPayload({ entries: [SYNTHETIC_TRANSLATION], brandIds: args.selectedBrandIds, tags: tagLimits().defaultTags });
        if (built && !built.ok) throw new LocalizationMcpError("INTERNAL_ERROR", "Synthetic payload could not be built.", { details: { issues: built.issues.map((i) => i.code) } });
        const payload = built ? built.payload : [];
        const confirmation = args.requestConfirmation
          ? await performElicitationProbe(
              ctx,
              handlerCtx,
              "app-probe",
              `Localization MCP — compatibility test confirmation (requested from the MCP App).\n${DIAGNOSTIC_NOTICE}\nProbe session: ${session.id}\nSynthetic brands selected: ${selectedBrands.map((b) => b.displayName).join(", ") || "none"}.`,
            )
          : { outcome: "not-requested" as const };
        const structured: z.infer<typeof ActionOutput> = {
          kind: "localization-mcp/app-probe-action",
          probeSessionId: session.id,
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
