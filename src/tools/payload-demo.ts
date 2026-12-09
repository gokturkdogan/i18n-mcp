import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { BRANDS, BRAND_IDS } from "../brands/registry.js";
import { STARTUP_BUILD } from "../build-info.js";
import { createProbeSessionStore, type ProbeSession } from "../diagnostics/probe-sessions.js";
import { LocalizationMcpError } from "../errors.js";
import { buildBulkUpsertPayload, type LocalizationEntry } from "../payload/builder.js";
import { assessEndpoint, DEFAULT_LOCALIZATION_ENDPOINT, effectiveAllowlist, FUTURE_REQUEST_CONTRACT } from "../payload/endpoint.js";
import { approvalImpact, computePlanFingerprint, type WorkflowMode } from "../payload/plan-identity.js";
import { tagLimits } from "../payload/tags.js";
import { buildPayloadDemoHtml, PAYLOAD_DEMO_NOTICE, PAYLOAD_DEMO_URI } from "../ui/payload-demo-html.js";
import { CURRENT_PHASE, SERVER_VERSION } from "../version.js";
import { guarded, requireValidConfig, textAndStructured, type ToolContext } from "./context.js";

/**
 * Synthetic payload export demo (PHASE 03.1). Diagnostic only: synthetic
 * entries, the authoritative brand registry, the dynamic tag model, the pure
 * payload builder, endpoint validation and the future plan identity. No API
 * request, no network activity, no repository access, no approval.
 */

export const PAYLOAD_DEMO_TOOL = "localization_open_payload_demo";
export const PAYLOAD_DEMO_UPDATE_TOOL = "localization_payload_demo_update";

/** Synthetic entries only — never real localization data. */
export const SYNTHETIC_ENTRIES: readonly LocalizationEntry[] = Object.freeze([
  Object.freeze({ key: "diagnosticDiscoverKey", tr: "Keşfet", en: "Discover" }),
  Object.freeze({ key: "diagnosticFreeShippingKey", tr: "Ücretsiz Kargo", en: "Free Shipping" }),
]);

export function demoSessionMarker(id: string): string {
  return `[localization-mcp payload-demo-session ${id}]`;
}

interface DemoData {
  lastRevision: number;
  lastPlanFingerprint: string | null;
}

const demoSessions = createProbeSessionStore();
const demoData = new WeakMap<ProbeSession, DemoData>();

const BrandOut = z.object({ id: z.string(), displayName: z.string(), tenantId: z.int(), storeId: z.int() });
const EntryOut = z.object({ key: z.string(), tr: z.string(), en: z.string() });
const RecordOut = z.object({
  key: z.string(),
  storeId: z.int(),
  tenantId: z.int(),
  lastModifiedId: z.int(),
  tag: z.array(z.string()),
  values: z.tuple([z.object({ value: z.string(), languageCode: z.literal("tr") }), z.object({ value: z.string(), languageCode: z.literal("en") })]),
});

const SessionOut = z.object({
  kind: z.literal("localization-mcp/payload-demo"),
  diagnosticOnly: z.literal(true),
  notice: z.string(),
  demoSessionId: z.string(),
  expiresAt: z.string(),
  resourceUri: z.string(),
  brands: z.array(BrandOut),
  entries: z.array(EntryOut),
  defaults: z.object({ tags: z.array(z.string()), endpoint: z.string(), workflowMode: z.literal("MANUAL_EXPORT") }),
  limits: z.object({ maxTags: z.int(), maxTagLength: z.int() }),
  build: z.object({ version: z.string(), phase: z.string(), buildId: z.string() }),
});

const PreviewOut = z.object({
  ready: z.boolean(),
  json: z.string().nullable(),
  sha256: z.string().nullable(),
  payload: z.array(RecordOut).nullable(),
  counts: z.object({ logicalKeys: z.int(), brands: z.int(), records: z.int(), languageValues: z.int(), tags: z.int(), bytes: z.int() }),
  issues: z.array(z.string()),
  tagErrors: z.array(z.object({ fragment: z.string(), reason: z.string() })),
  validity: z.object({ schema: z.enum(["VALID", "NOT_READY"]), repositoryCollision: z.literal("NOT_CHECKED (synthetic entries)"), remoteApi: z.literal("NOT_CHECKED") }),
});

const EndpointOut = z.object({
  input: z.string(),
  syntax: z.object({
    status: z.enum(["EMPTY", "INVALID", "VALID_SYNTAX"]),
    canonical: z.string().optional(),
    scheme: z.string().optional(),
    host: z.string().optional(),
    canonicalDiffersFromInput: z.boolean().optional(),
    reasons: z.array(z.string()).optional(),
    warnings: z.array(z.string()).optional(),
  }),
  isDefault: z.boolean(),
  locallyAllowlisted: z.boolean(),
  approvedForLiveExecution: z.literal(false),
  liveExecutionBlockers: z.array(z.string()),
  networkActivity: z.literal("none"),
});

const OpenOutput = SessionOut.extend({ preview: PreviewOut.nullable() });

const UpdateOutput = z.object({
  kind: z.literal("localization-mcp/payload-demo-update"),
  demoSessionId: z.string(),
  revision: z.int(),
  diagnosticOnly: z.literal(true),
  notice: z.string(),
  session: SessionOut,
  selection: z.object({ brandIds: z.array(z.string()), entryKeys: z.array(z.string()), tags: z.array(z.string()), workflowMode: z.enum(["MANUAL_EXPORT", "DIRECT_API_SUBMISSION"]) }),
  preview: PreviewOut,
  endpoint: EndpointOut,
  plan: z.object({ fingerprint: z.string(), approvalImpact: z.enum(["NO_PRIOR_PLAN", "UNCHANGED", "INVALIDATED"]), boundValues: z.array(z.string()) }),
  directSubmission: z.object({ enabled: z.literal(false), reasons: z.array(z.string()) }),
  apiRequestSent: z.literal(false),
  repositoryModified: z.literal(false),
  networkActivity: z.literal("none"),
});

const SessionIdInput = z.string().min(1).max(64).describe("demoSessionId from the localization_open_payload_demo result of THIS view.");
const TagInput = z.array(z.string().max(200)).max(50);

let cachedHtml: string | undefined;

function sessionOut(session: ProbeSession): z.infer<typeof SessionOut> {
  const limits = tagLimits();
  return {
    kind: "localization-mcp/payload-demo",
    diagnosticOnly: true,
    notice: PAYLOAD_DEMO_NOTICE,
    demoSessionId: session.id,
    expiresAt: new Date(session.expiresAt).toISOString(),
    resourceUri: PAYLOAD_DEMO_URI,
    brands: BRANDS.map((b) => ({ ...b })),
    entries: SYNTHETIC_ENTRIES.map((e) => ({ ...e })),
    defaults: { tags: [...limits.defaultTags], endpoint: DEFAULT_LOCALIZATION_ENDPOINT, workflowMode: "MANUAL_EXPORT" },
    limits: { maxTags: limits.maxTags, maxTagLength: limits.maxTagLength },
    build: { version: SERVER_VERSION, phase: CURRENT_PHASE, buildId: STARTUP_BUILD.buildId },
  };
}

function preview(entryKeys: readonly string[], brandIds: readonly string[], tags: readonly string[]): z.infer<typeof PreviewOut> {
  const entries = SYNTHETIC_ENTRIES.filter((e) => entryKeys.includes(e.key));
  const built = buildBulkUpsertPayload({ entries, brandIds, tags });
  if (built.ok) {
    return { ready: true, json: built.json, sha256: built.sha256, payload: structuredClone(built.payload), counts: { ...built.counts }, issues: [], tagErrors: [], validity: { schema: "VALID", repositoryCollision: "NOT_CHECKED (synthetic entries)", remoteApi: "NOT_CHECKED" } };
  }
  const knownBrands = new Set(brandIds.filter((id) => (BRAND_IDS as readonly string[]).includes(id))).size;
  return {
    ready: false,
    json: null,
    sha256: null,
    payload: null,
    counts: { logicalKeys: entries.length, brands: knownBrands, records: 0, languageValues: 0, tags: built.tagErrors.length ? 0 : new Set(tags.map((t) => t.trim()).filter(Boolean)).size, bytes: 0 },
    issues: built.issues.map((i) => `${i.code}: ${i.detail}`),
    tagErrors: built.tagErrors.map((t) => ({ fragment: t.fragment, reason: t.reason })),
    validity: { schema: "NOT_READY", repositoryCollision: "NOT_CHECKED (synthetic entries)", remoteApi: "NOT_CHECKED" },
  };
}

function requireDemoSession(id: string): { session: ProbeSession; data: DemoData } {
  const found = demoSessions.lookup(id);
  if (!found.ok) throw new LocalizationMcpError("PROBE_SESSION_NOT_FOUND", `Payload demo session is ${found.reason}. Open a new demo with ${PAYLOAD_DEMO_TOOL}.`, { details: { reason: found.reason } });
  let data = demoData.get(found.session);
  if (!data) {
    data = { lastRevision: 0, lastPlanFingerprint: null };
    demoData.set(found.session, data);
  }
  return { session: found.session, data };
}

export function registerPayloadDemo(ctx: ToolContext): void {
  const ro = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

  registerAppResource(
    ctx.server,
    "Localization MCP payload export demo",
    PAYLOAD_DEMO_URI,
    { description: "Synthetic payload export demo. Makes no network requests.", _meta: { ui: { prefersBorder: true } } },
    () => {
      cachedHtml ??= buildPayloadDemoHtml();
      return { contents: [{ uri: PAYLOAD_DEMO_URI, mimeType: RESOURCE_MIME_TYPE, text: cachedHtml }] };
    },
  );

  registerAppTool(
    ctx.server,
    PAYLOAD_DEMO_TOOL,
    {
      title: "Open synthetic payload export demo",
      description:
        "Harmless diagnostic. Opens an interactive MCP App with SYNTHETIC localization entries: brand checkboxes, dynamic tags, the exact bulkupsert JSON preview with copy, and an editable (never contacted) API endpoint. Optional selectedBrandIds/tags also return the synthetic JSON in text for hosts without MCP Apps. No API request, no network activity, nothing modified.",
      inputSchema: z.strictObject({
        selectedBrandIds: z.array(z.enum(BRAND_IDS)).max(10).optional().describe("Optional, text-mode preview only: brands to include."),
        tags: TagInput.optional().describe('Optional, text-mode preview only: tags (default ["atlas"]).'),
      }),
      outputSchema: OpenOutput,
      annotations: { ...ro, idempotentHint: false },
      _meta: { ui: { resourceUri: PAYLOAD_DEMO_URI, visibility: ["model", "app"] } },
    },
    (args) =>
      guarded(ctx, PAYLOAD_DEMO_TOOL, () => {
        requireValidConfig(ctx);
        const session = demoSessions.create();
        demoData.set(session, { lastRevision: 0, lastPlanFingerprint: null });
        const p = args.selectedBrandIds ? preview(SYNTHETIC_ENTRIES.map((e) => e.key), args.selectedBrandIds, args.tags ?? tagLimits().defaultTags) : null;
        const text = [
          `Localization MCP — Payload Export Demo. ${PAYLOAD_DEMO_NOTICE}`,
          `If the host supports MCP Apps, an interactive view from ${PAYLOAD_DEMO_URI} should now be visible. No brand is selected by default.`,
          ...(p
            ? p.ready
              ? [`Synthetic JSON payload (${p.counts.logicalKeys} keys × ${p.counts.brands} brands = ${p.counts.records} records, ${p.counts.languageValues} language values; schema-valid only, not verified remotely):`, p.json as string]
              : [`Synthetic payload not ready: ${p.issues.join("; ")}`]
            : []),
          demoSessionMarker(session.id),
        ].join("\n");
        return Promise.resolve(textAndStructured(text, { ...sessionOut(session), preview: p }));
      }),
  );

  registerAppTool(
    ctx.server,
    PAYLOAD_DEMO_UPDATE_TOOL,
    {
      title: "Payload export demo update (app-only)",
      description:
        "App-only diagnostic used by the payload export demo view. Rebuilds the SYNTHETIC payload with the server-side payload builder for the given brands, entries and tags, validates the endpoint text (no network activity) and reports the future plan fingerprint. Revisions must increase; stale or foreign requests are rejected. Never sends anything.",
      inputSchema: z.strictObject({
        demoSessionId: SessionIdInput,
        revision: z.int().min(1).max(1_000_000_000),
        selectedBrandIds: z.array(z.string().max(64)).max(10),
        selectedEntryKeys: z.array(z.string().max(128)).max(10),
        tags: TagInput,
        endpoint: z.string().max(4096),
        workflowMode: z.enum(["MANUAL_EXPORT", "DIRECT_API_SUBMISSION"]),
      }),
      outputSchema: UpdateOutput,
      annotations: { ...ro, idempotentHint: false },
      _meta: { ui: { resourceUri: PAYLOAD_DEMO_URI, visibility: ["app"] } },
    },
    (args) =>
      guarded(ctx, PAYLOAD_DEMO_UPDATE_TOOL, () => {
        requireValidConfig(ctx);
        const { session, data } = requireDemoSession(args.demoSessionId);
        if (args.revision <= data.lastRevision) {
          throw new LocalizationMcpError("STALE_REVISION", `Revision ${args.revision} is not newer than ${data.lastRevision}; stale requests are never applied.`, { details: { lastRevision: data.lastRevision } });
        }
        data.lastRevision = args.revision;
        const unknownEntries = args.selectedEntryKeys.filter((k) => !SYNTHETIC_ENTRIES.some((e) => e.key === k));
        if (unknownEntries.length) throw new LocalizationMcpError("INVALID_INPUT", "Only the synthetic demo entries can be selected.", { details: { unknownEntries } });
        const p = preview(args.selectedEntryKeys, args.selectedBrandIds, args.tags);
        const endpoint = assessEndpoint(args.endpoint, effectiveAllowlist());
        const mode: WorkflowMode = args.workflowMode;
        const fingerprint = computePlanFingerprint({
          workflowMode: mode,
          scopeId: null,
          profileId: null,
          entries: SYNTHETIC_ENTRIES.filter((e) => args.selectedEntryKeys.includes(e.key)),
          brandIds: BRANDS.filter((b) => args.selectedBrandIds.includes(b.id)).map((b) => b.id),
          tags: p.ready ? (p.payload?.[0]?.tag ?? []) : args.tags,
          payloadSha256: p.sha256,
          endpoint: endpoint.syntax.status === "VALID_SYNTAX" ? endpoint.syntax.canonical : args.endpoint,
          sourcePatchId: null,
        });
        const impact = approvalImpact(data.lastPlanFingerprint, fingerprint);
        data.lastPlanFingerprint = fingerprint;
        const structured: z.infer<typeof UpdateOutput> = {
          kind: "localization-mcp/payload-demo-update",
          demoSessionId: session.id,
          revision: args.revision,
          diagnosticOnly: true,
          notice: PAYLOAD_DEMO_NOTICE,
          session: sessionOut(session),
          selection: { brandIds: BRANDS.filter((b) => args.selectedBrandIds.includes(b.id)).map((b) => b.id), entryKeys: [...args.selectedEntryKeys], tags: [...args.tags], workflowMode: mode },
          preview: p,
          endpoint: structuredClone(endpoint),
          plan: {
            fingerprint,
            approvalImpact: impact,
            boundValues: ["workflowMode", "scopeId", "profileId", "entries (keys, tr, en)", "brandIds", "tags", "payloadSha256", mode === "DIRECT_API_SUBMISSION" ? "endpoint" : "endpoint (unused in manual export)", "sourcePatchId"],
          },
          directSubmission: {
            enabled: false,
            reasons: [`Direct submission is not implemented in ${CURRENT_PHASE} (future: ${FUTURE_REQUEST_CONTRACT.method} with accept: */* and Content-Type: application/json).`, ...endpoint.liveExecutionBlockers],
          },
          apiRequestSent: false,
          repositoryModified: false,
          networkActivity: "none",
        };
        const text = `Payload demo revision ${args.revision}: ${p.ready ? `${p.counts.records} synthetic record(s), ${p.counts.languageValues} language value(s)` : `not ready (${p.issues.length} issue(s))`}; endpoint ${endpoint.syntax.status}; plan ${fingerprint.slice(0, 12)} (${impact}). No API request sent.`;
        return Promise.resolve(textAndStructured(text, structured));
      }),
  );
}
