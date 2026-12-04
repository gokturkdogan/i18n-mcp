import { getUiCapability, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { ClientCapabilities, Implementation } from "@modelcontextprotocol/server";
import { elicitationFormSupported } from "./elicitation-probe.js";
import type { Observations } from "./observations.js";
import { looksUninterpolated, WORKSPACE_ENV } from "../workspace/workspace-probe.js";

/**
 * Capability evidence report (ADR-025).
 *
 * Status vocabulary:
 *   unsupported — the client did not advertise the capability
 *   advertised  — the client advertised it, but this server has not seen it work
 *   observed    — this server observed protocol-level evidence on this connection
 *   unknown     — no basis to decide
 *
 * "verified" is NEVER set by the server. Verification means a human performed
 * the manual Cursor smoke test (docs/MANUAL_SMOKE_TEST.md) and recorded it in
 * docs/CURSOR_COMPATIBILITY.md.
 */

export type EvidenceStatus = "unsupported" | "advertised" | "observed" | "unknown";

export interface CapabilityEntry {
  status: EvidenceStatus;
  advertised: boolean | null;
  observed: string | null;
  verified: false;
  note: string;
}

export interface ToolInfo {
  name: string;
  visibility: string[];
}

export interface CapabilityReportInput {
  protocolVersion: string | undefined;
  clientInfo: Implementation | undefined;
  clientCapabilities: ClientCapabilities | undefined;
  serverCapabilities: Record<string, unknown>;
  observations: Observations;
  workspaceEnvValue: string | undefined;
  tools: ToolInfo[];
}

const VERIFY_NOTE = "Server-side evidence only. Human verification is recorded in docs/CURSOR_COMPATIBILITY.md.";

function entry(advertised: boolean | null, observed: string | null, note: string): CapabilityEntry {
  const status: EvidenceStatus = advertised === null ? "unknown" : !advertised ? (observed ? "observed" : "unsupported") : observed ? "observed" : "advertised";
  return { status, advertised, observed, verified: false, note };
}

export function buildCapabilityReport(input: CapabilityReportInput) {
  const caps = input.clientCapabilities;
  const obs = input.observations;
  const initialized = caps !== undefined;

  const elicitationCaps = caps?.elicitation as Record<string, unknown> | undefined;
  const humanLikeOutcomes = obs.elicitations.filter((e) => ["accepted", "accepted_unconfirmed", "declined", "cancelled"].includes(e.outcome));
  const lastElicitation = obs.elicitations.at(-1);
  const elicitation = {
    ...entry(
      initialized ? elicitationFormSupported(caps) : null,
      humanLikeOutcomes.length > 0 ? `Received ${humanLikeOutcomes.length} elicitation response(s); last outcome: ${lastElicitation?.outcome ?? "n/a"}.` : null,
      "A response proves the client answered, not that a human did. " + VERIFY_NOTE,
    ),
    modes: { form: elicitationFormSupported(caps), url: elicitationCaps?.url !== undefined },
    recentOutcomes: obs.elicitations.slice(-5),
  };

  const uiCap = getUiCapability(caps);
  const appsAdvertised = initialized ? Boolean(uiCap?.mimeTypes?.includes(RESOURCE_MIME_TYPE)) : null;
  const appEvidence: string[] = [];
  if (obs.appResourceReads > 0) appEvidence.push(`UI resource read ${obs.appResourceReads} time(s)`);
  if (obs.appStateFetches > 0) appEvidence.push(`app-only state fetch called ${obs.appStateFetches} time(s) (caller origin unverifiable)`);
  if (obs.appActionCalls > 0) appEvidence.push(`app-only diagnostic tool called ${obs.appActionCalls} time(s) (caller origin cannot be verified by the server)`);
  const mcpApps = {
    ...entry(appsAdvertised, appEvidence.length > 0 ? appEvidence.join("; ") + "." : null, "Rendering and interaction can only be verified visually. " + VERIFY_NOTE),
    extension: "io.modelcontextprotocol/ui",
    advertisedMimeTypes: uiCap?.mimeTypes ?? [],
  };

  const roots = {
    ...entry(
      initialized ? caps?.roots !== undefined : null,
      obs.roots ? `roots/list ${obs.roots.status}${obs.roots.status === "ok" ? ` (${obs.roots.count} root(s))` : ""}.` : null,
      "Call localization_probe_workspace to exercise roots/list. " + VERIFY_NOTE,
    ),
    listChanged: (caps?.roots as { listChanged?: boolean } | undefined)?.listChanged ?? null,
  };

  const envValue = input.workspaceEnvValue;
  const envPresent = envValue !== undefined && envValue !== "";
  const workspaceContext = {
    environmentVariable: {
      name: WORKSPACE_ENV,
      present: envPresent,
      uninterpolatedPlaceholder: envPresent && looksUninterpolated(envValue),
    },
    rootsStatus: roots.status,
    processCwdUsed: false,
    note: "process.cwd() is never used to identify the target repository.",
  };

  return {
    negotiatedProtocolVersion: input.protocolVersion ?? null,
    client: input.clientInfo ? { name: input.clientInfo.name, version: input.clientInfo.version } : null,
    advertisedClientCapabilities: caps ?? null,
    serverCapabilities: input.serverCapabilities,
    capabilities: {
      elicitation,
      mcpApps,
      roots,
      sampling: {
        ...entry(initialized ? caps?.sampling !== undefined : null, null, "Not used by this server (INV-011)."),
      },
    },
    workspaceContext,
    diagnosticTools: input.tools,
    statusLegend: {
      unsupported: "not advertised by the client",
      advertised: "advertised by the client; not yet observed working",
      observed: "protocol-level evidence observed on this connection",
      unknown: "no basis to decide (e.g. not initialized)",
      verified: "never set by the server; requires the manual Cursor smoke test",
    },
  };
}

export type CapabilityReport = ReturnType<typeof buildCapabilityReport>;
