/** Server identity. A unit test asserts that SERVER_VERSION matches package.json. */
export const SERVER_NAME = "localization-mcp";
export const SERVER_TITLE = "Localization MCP";
export const SERVER_VERSION = "0.12.0";

/**
 * Git mutation is never possible: no Git command that changes a repository is in the allowlist. API submission and
 * source replacement exist but are offered only when the OWNER policy enables them and each
 * execution starts from one Send Request click in the browser review; `localization_health` reports availability.
 */
export const GIT_MUTATION = "disabled" as const;
