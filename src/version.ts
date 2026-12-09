/** Server identity. A unit test asserts that SERVER_VERSION matches package.json. */
export const SERVER_NAME = "localization-mcp";
export const SERVER_TITLE = "Localization MCP";
export const SERVER_VERSION = "0.11.0";
export const CURRENT_PHASE = "PHASE 11";

/**
 * The server (through PHASE 11) contains no reachable mutation execution path. These values are
 * reported by diagnostics; they are not switches. There is intentionally no
 * configuration or environment variable that can change them.
 */
export const MUTATION_STATUS = Object.freeze({
  localizationApi: "disabled",
  sourceReplacement: "disabled",
  gitMutation: "disabled",
  reason:
    "No API transport and no Git mutation code exist, and the PHASE 08 internal source writer has no production caller; PHASE 02/03 add only read-only Git scope analysis and repository discovery; PHASE 03.1 adds a pure payload builder and a synthetic export demo (no HTTP client); PHASE 04 adds read-only static text extraction; PHASE 04.1 adds read-only Vue SFC / Nuxt / vue-i18n analysis (parser APIs only, nothing executed); PHASE 05 adds in-memory translation drafts and same-session key reservations (no AI-provider client); PHASE 06 adds in-memory payload plans and an API client foundation with an injected transport only — no network transport exists and no tool can execute a request; PHASE 07 adds the interactive review and review-only host confirmations (no execution authorization); PHASE 08 adds read-only replacement planning and source diffs (production source replacement disabled); PHASE 09 adds operation records, reconciliation, coordination and read-only recovery inspection (the synthetic execution harness has no production caller); PHASE 10 adds integrated verification, rule-driven binding selection and an owner-local state-directory foundation that no production module imports; PHASE 11 adds local installation, packaging and prerequisite diagnostics only. " +
    "Live API writes additionally remain blocked by BLK-001…BLK-006.",
} as const);
