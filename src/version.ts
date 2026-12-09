/** Server identity. A unit test asserts that SERVER_VERSION matches package.json. */
export const SERVER_NAME = "localization-mcp";
export const SERVER_TITLE = "Localization MCP";
export const SERVER_VERSION = "0.12.0";
export const CURRENT_PHASE = "ACTIVATION CANDIDATE";

/**
 * Git mutation is never possible: no Git command that changes a repository is in the allowlist. API submission and
 * source replacement exist (activation milestone) but are offered only when the OWNER policy enables them and each
 * execution is accepted in a host dialog; `localization_health` reports their availability from that policy.
 */
export const GIT_MUTATION = "disabled" as const;
