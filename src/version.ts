/** Server identity. A unit test asserts that SERVER_VERSION matches package.json. */
export const SERVER_NAME = "localization-mcp";
export const SERVER_TITLE = "Localization MCP";
export const SERVER_VERSION = "0.2.0";
export const CURRENT_PHASE = "PHASE 02";

/**
 * The server (through PHASE 02) contains no mutation execution path at all. These values are
 * reported by diagnostics; they are not switches. There is intentionally no
 * configuration or environment variable that can change them.
 */
export const MUTATION_STATUS = Object.freeze({
  localizationApi: "disabled",
  sourceReplacement: "disabled",
  gitMutation: "disabled",
  reason:
    "No API client, source writer or Git mutation code exists; PHASE 02 adds only read-only Git scope analysis. " +
    "Live API writes additionally remain blocked by BLK-001…BLK-006.",
} as const);
