import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import type { Env, LoadedConfig } from "../config/load-config.js";
import type { Config } from "../config/schema.js";
import type { Observations } from "../diagnostics/observations.js";
import type { ScopeStore } from "../scope/scope-store.js";
import type { ProfileStore } from "../intel/profile.js";
import type { ExtractionStore } from "../extract/store.js";
import type { DraftStore } from "../draft/store.js";
import type { PlanStore } from "../payload/plan-store.js";
import type { ReviewSessionStore } from "../review/session-store.js";
import type { ReplacementStore } from "../replace/store.js";
import type { OperationStore } from "../operation/store.js";
import type { RepositoryCoordinator } from "../operation/coordinator.js";
import type { ManifestStore } from "../operation/manifest.js";
import type { StateDirectory } from "../operation/state-dir.js";
import type { Transport } from "../api/client.js";
import type { createExecutionAuthorizationStore } from "../review/authorization.js";
import { LocalizationMcpError, toToolErrorResult } from "../errors.js";
import type { GitRunner } from "../git/git-runner.js";
import type { BrowserLauncher } from "../browser/launch.js";
import type { BrowserReviewRuntime } from "./browser-review.js";
import type { OneClickRuns } from "./one-click-state.js";
import type { Logger } from "../logging/logger.js";

export interface ToolContext {
  server: McpServer;
  logger: Logger;
  loadedConfig: LoadedConfig;
  observations: Observations;
  scopeStore: ScopeStore;
  /** Server-owned repository intelligence profiles. */
  profileStore: ProfileStore;
  /** Server-owned static text extraction snapshots. */
  extractionStore: ExtractionStore;
  /** Server-owned translation drafts and same-session key reservations. */
  draftStore: DraftStore;
  /** Server-owned payload plans. */
  planStore: PlanStore;
  /** Interactive review sessions. */
  reviewSessions: ReviewSessionStore;
  /** Immutable source replacement plans (preview only, never written by production code). */
  replacementStore: ReplacementStore;
  /** Localization operations with retained exact payloads (in memory, bounded). */
  operationStore: OperationStore;
  /** In-process repository coordination for future mutations. */
  coordinator: RepositoryCoordinator;
  /** Operation records: durable in the private state directory when the owner enabled it, else in memory. */
  manifestStore: ManifestStore;
  /** Owner-enabled private state directory (durable records + cross-process locks), or null with the reason. */
  stateDir: StateDirectory | null;
  stateDirProblem: string | null;
  /** The real network transport (built-in http/https; tests inject an isolated loopback transport). */
  transport: Transport;
  /** Single-use internal execution authorizations (API_SUBMISSION / SOURCE_REPLACEMENT), granted by the executor per step. */
  authorizations: ReturnType<typeof createExecutionAuthorizationStore>;
  /** Names of the tools actually registered on this server (health reports their count). */
  registeredTools: string[];
  /** Mutable counter for the bounded scope-operation concurrency gate. */
  scopeOps: { active: number };
  env: Env;
  installDir: string;
  homedir: string;
  cwd: string;
  git: GitRunner;
  /** Lazily started Local Browser Review listener and its sessions (null until a browser review is opened). */
  browserReview: BrowserReviewRuntime;
  /** Fixed default-browser launcher (validated loopback review URLs only). */
  browserLauncher: BrowserLauncher;
  /** Progress/results of one-click Send Request executions, per review session (memory only). */
  oneClickRuns: OneClickRuns;
}

/** Owner activation policy from the owner-controlled config file (never from a tool input); fail closed when invalid. */
export function activationPolicy(ctx: Pick<ToolContext, "loadedConfig">): Config["activation"] {
  return ctx.loadedConfig.ok ? ctx.loadedConfig.config.activation : { stateDirectory: "DISABLED", sourceWriter: "DISABLED", executionHosts: [] };
}

/** Tools other than health/capabilities fail closed when configuration is invalid. */
export function requireValidConfig(ctx: ToolContext): Config {
  if (!ctx.loadedConfig.ok) {
    throw new LocalizationMcpError("CONFIG_INVALID", `${ctx.loadedConfig.error.message} Fix the configuration and restart the server.`, {
      details: { issues: ctx.loadedConfig.error.issues, configPath: ctx.loadedConfig.configPath },
    });
  }
  return ctx.loadedConfig.config;
}

/** Runs a tool body and converts any error into a structured tool error result. */
export async function guarded(ctx: ToolContext, toolName: string, body: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    ctx.logger.debug("tool call", { tool: toolName });
    return await body();
  } catch (error) {
    return toToolErrorResult(error, ctx.logger, toolName);
  }
}

/**
 * Every tool returns a concise human-readable text AND machine-readable
 * structuredContent. The final text line names the structured
 * fields (keys only, no values) so an observer who only sees the text can
 * tell that structuredContent was sent separately.
 */
export function textAndStructured(text: string, structured: Record<string, unknown>): CallToolResult {
  const footer = `[structuredContent sent separately: ${Object.keys(structured).join(", ")}]`;
  return { content: [{ type: "text", text: `${text}\n${footer}` }], structuredContent: structured };
}
