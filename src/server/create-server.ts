import { McpServer } from "@modelcontextprotocol/server";
import type { Env, LoadedConfig } from "../config/load-config.js";
import { createObservations, type Observations } from "../diagnostics/observations.js";
import { createProbeSessionStore } from "../diagnostics/probe-sessions.js";
import { defaultConfig } from "../config/load-config.js";
import { createScopeStore } from "../scope/scope-store.js";
import { registerGitScopeTools } from "../tools/git-scope.js";
import { createGitRunner, type GitRunner } from "../git/git-runner.js";
import type { Logger } from "../logging/logger.js";
import { registerAppProbe } from "../tools/app-probe.js";
import { registerApprovalProbeTool } from "../tools/approval-probe.js";
import { registerCapabilitiesTool } from "../tools/capabilities.js";
import type { ToolContext } from "../tools/context.js";
import { registerHealthTool } from "../tools/health.js";
import { registerWorkspaceProbeTool } from "../tools/workspace-probe.js";
import { CURRENT_PHASE, SERVER_NAME, SERVER_TITLE, SERVER_VERSION } from "../version.js";

export interface ServerDependencies {
  logger: Logger;
  loadedConfig: LoadedConfig;
  env: Env;
  /** Canonical MCP installation directory (never a valid target repository). */
  installDir: string;
  homedir: string;
  cwd: string;
  git?: GitRunner;
}

export const SERVER_INSTRUCTIONS = [
  `${SERVER_TITLE} is in ${CURRENT_PHASE}: a diagnostic foundation only.`,
  "All tools are read-only. There is no localization, API submission or source replacement capability yet.",
  "Use localization_scan_git_scope (with workspacePath = the open repository) to create a read-only Git scope snapshot; then localization_get_git_scope, localization_validate_git_scope and localization_narrow_git_scope with its scopeId.",
  "Use localization_health and localization_get_capabilities to inspect the server and host.",
  "Use localization_probe_workspace with the absolute path of the open repository to test workspace identification.",
  "localization_probe_approval and localization_probe_app test host dialogs and MCP Apps rendering; their results are never authorization.",
].join(" ");

/**
 * Creates the MCP server and registers the PHASE 01 diagnostic surface.
 * Protocol wiring lives here; configuration, diagnostics and workspace logic
 * live in their own modules.
 */
export function createLocalizationServer(deps: ServerDependencies): { server: McpServer; observations: Observations } {
  const server = new McpServer(
    { name: SERVER_NAME, title: SERVER_TITLE, version: SERVER_VERSION },
    { capabilities: { tools: {}, resources: {} }, instructions: SERVER_INSTRUCTIONS },
  );
  const observations = createObservations();
  const scopeConfig = (deps.loadedConfig.ok ? deps.loadedConfig.config : defaultConfig()).scope;
  const ctx: ToolContext = {
    server,
    logger: deps.logger,
    loadedConfig: deps.loadedConfig,
    observations,
    probeSessions: createProbeSessionStore(),
    scopeStore: createScopeStore({ maxScopes: scopeConfig.maxScopes, ttlMs: scopeConfig.ttlMs }),
    scopeOps: { active: 0 },
    env: deps.env,
    installDir: deps.installDir,
    homedir: deps.homedir,
    cwd: deps.cwd,
    git: deps.git ?? createGitRunner({ timeoutMs: scopeConfig.gitTimeoutMs, maxOutputBytes: scopeConfig.maxGitOutputBytes }),
  };

  registerHealthTool(ctx);
  registerCapabilitiesTool(ctx);
  registerWorkspaceProbeTool(ctx);
  registerApprovalProbeTool(ctx);
  registerAppProbe(ctx);
  registerGitScopeTools(ctx);

  return { server, observations };
}
