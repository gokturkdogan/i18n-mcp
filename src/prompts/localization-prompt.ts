import type { McpServer } from "@modelcontextprotocol/server";
import { LOCALIZATION_PROMPT, localizationPromptText } from "../workflow/localization-workflow.js";

/**
 * Registers the single native MCP prompt `localization` (PHASE 12.2): no arguments; prompts/list and prompts/get only
 * return the canonical workflow text — retrieval reads no repository, calls no tool, changes no state and authorizes
 * nothing. Running the workflow is the host agent's job, through the existing tools and their unchanged safeguards.
 */
export function registerLocalizationPrompt(server: McpServer): void {
  server.registerPrompt(LOCALIZATION_PROMPT.name, { title: LOCALIZATION_PROMPT.title, description: LOCALIZATION_PROMPT.description }, () => ({
    description: LOCALIZATION_PROMPT.description,
    messages: [{ role: "user" as const, content: { type: "text" as const, text: localizationPromptText() } }],
  }));
}
