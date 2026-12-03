/** Server identity. A unit test asserts that SERVER_VERSION matches package.json. */
export const SERVER_NAME = "localization-mcp";
export const SERVER_TITLE = "Localization MCP";
export const SERVER_VERSION = "0.1.0";
export const CURRENT_PHASE = "PHASE 01";

/**
 * PHASE 01 contains no mutation execution path at all. These values are
 * reported by diagnostics; they are not switches. There is intentionally no
 * configuration or environment variable that can change them.
 */
export const MUTATION_STATUS = Object.freeze({
  localizationApi: "disabled",
  sourceReplacement: "disabled",
  gitMutation: "disabled",
  reason:
    "PHASE 01 is a diagnostic foundation. No API client, source writer or Git mutation code exists. " +
    "Live API writes additionally remain blocked by BLK-001…BLK-006.",
} as const);
