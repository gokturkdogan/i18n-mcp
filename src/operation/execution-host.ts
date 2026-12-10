import type { ClientCapabilities } from "@modelcontextprotocol/server";
import { getUiCapability, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { elicitationFormSupported } from "../diagnostics/elicitation.js";

/**
 * Execution host gate (checked by the executor before any authorization, dialog, lock or request).
 *
 * A host dialog answer is not proof that a human answered it: some clients (e.g. Claude Code `Elicitation` hooks) can
 * answer elicitation requests automatically. Execution is therefore offered only to clients the OWNER listed in the
 * owner-only config (`activation.executionHosts`, exact clientInfo.name values; empty by default) AND that advertise
 * MCP Apps (the interactive review the developer works in) AND form elicitation. Client identity and capabilities are
 * self-reported by the connecting process: this is an owner trust decision about the hosts on that machine, never
 * authentication. Every check here only narrows; nothing here grants an authorization.
 */

export interface ExecutionHostInput {
  clientName: string | undefined;
  capabilities: ClientCapabilities | undefined;
  approvedHosts: readonly string[];
}

export interface ExecutionHostDecision {
  allowed: boolean;
  reason: string;
  client: string | null;
}

export function evaluateExecutionHost(input: ExecutionHostInput): ExecutionHostDecision {
  const client = input.clientName ?? null;
  const refuse = (reason: string): ExecutionHostDecision => ({ allowed: false, reason, client });
  if (input.approvedHosts.length === 0) return refuse("no owner-approved execution host (owner policy activation.executionHosts is empty)");
  if (client === null || !input.approvedHosts.includes(client)) return refuse(`this MCP client${client ? ` (${client})` : ""} is not an owner-approved execution host (activation.executionHosts)`);
  const ui = getUiCapability(input.capabilities);
  if (!ui?.mimeTypes?.includes(RESOURCE_MIME_TYPE)) return refuse("the client does not advertise MCP Apps; execution is offered only inside the interactive review of an owner-approved host");
  if (!elicitationFormSupported(input.capabilities)) return refuse("the client does not advertise form elicitation (host dialogs)");
  return { allowed: true, reason: `owner-approved execution host ${client} (self-reported identity; owner trust decision)`, client };
}
