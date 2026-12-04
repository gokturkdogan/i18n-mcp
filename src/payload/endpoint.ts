/**
 * Localization API endpoint model (PHASE 03.1, API_CONTRACT.md §6).
 *
 * Four separate questions, never conflated:
 *   1. editable input  — any text the user typed (may be empty in Manual Export Mode);
 *   2. syntax          — a well-formed absolute http(s) URL without credentials or fragment;
 *   3. local allowlist — the canonical URL is on the COMPILED-IN allowlist (API_CONTRACT §6):
 *                        in PHASE 03.1 only the owner-provided default. Tool input, repository
 *                        content, configuration files and the agent cannot extend it (how further
 *                        destinations get authorized is OD-041, PHASE 06);
 *   4. live execution  — always false in this phase (api.mode "disabled", BLK-001…007).
 *
 * Pure parsing only (WHATWG URL): no DNS lookup, connection, HEAD request or
 * any other network activity. There is no HTTP client in this code base.
 */

/**
 * Owner-provided default destination (internal TEST environment), exact capitalization and path.
 * This file is the only place in src/ allowed to name this host (static test in side-effects.test.ts).
 */
export const DEFAULT_LOCALIZATION_ENDPOINT = "http://test.internal.api.beymen.com/localization-api/api/Localization/bulkupsert";

/** Future request contract (not implemented): method and headers. */
export const FUTURE_REQUEST_CONTRACT = Object.freeze({ method: "POST", headers: Object.freeze({ accept: "*/*", "Content-Type": "application/json" }), body: "the exported JSON array" });

export const MAX_ENDPOINT_LENGTH = 2048;

export type EndpointSyntax =
  | { status: "EMPTY" }
  | { status: "INVALID"; reasons: string[] }
  | { status: "VALID_SYNTAX"; canonical: string; scheme: "http" | "https"; host: string; canonicalDiffersFromInput: boolean; warnings: string[] };

export function validateEndpointSyntax(input: string): EndpointSyntax {
  if (input.length === 0) return { status: "EMPTY" };
  const reasons: string[] = [];
  if (input.length > MAX_ENDPOINT_LENGTH) reasons.push(`longer than ${MAX_ENDPOINT_LENGTH} characters`);
  if (/[\p{Cc}\p{Cf}]/u.test(input)) reasons.push("contains control or invisible characters");
  if (/\s/u.test(input)) reasons.push("contains whitespace (surrounding whitespace is not trimmed silently)");
  if (input.includes("\\")) reasons.push("contains a backslash");
  if (input.includes("#")) reasons.push("contains a fragment (#)");
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(input)?.[1]?.toLowerCase();
  if (scheme === undefined) reasons.push("not an absolute URL");
  else if (scheme !== "http" && scheme !== "https") reasons.push(`unsupported scheme ${JSON.stringify(scheme)} (only http and https)`);
  else if (!/^[A-Za-z]+:\/\//.test(input)) reasons.push("scheme must be followed by //");
  if (reasons.length > 0) return { status: "INVALID", reasons };
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return { status: "INVALID", reasons: ["not a parseable URL"] };
  }
  const authority = input.slice(input.indexOf("//") + 2).split(/[/?]/)[0] ?? "";
  if (url.username !== "" || url.password !== "" || authority.includes("@")) reasons.push("embedded credentials are not allowed");
  if (url.hostname === "") reasons.push("missing host");
  if (reasons.length > 0) return { status: "INVALID", reasons };
  const warnings: string[] = [];
  if (url.protocol === "http:") warnings.push("plain HTTP: transport safety policy unresolved (BLK-005, OD-010)");
  if (url.search !== "") warnings.push("query string present");
  return { status: "VALID_SYNTAX", canonical: url.href, scheme: url.protocol === "https:" ? "https" : "http", host: url.hostname, canonicalDiffersFromInput: url.href !== input, warnings };
}

export interface EndpointAssessment {
  input: string;
  syntax: EndpointSyntax;
  isDefault: boolean;
  locallyAllowlisted: boolean;
  approvedForLiveExecution: false;
  liveExecutionBlockers: string[];
  networkActivity: "none";
}

/** Compiled-in allowlist (canonical URLs). `additional` exists for tests and a future owner-approved mechanism (OD-041); production code passes none. */
export function effectiveAllowlist(additional: readonly string[] = []): string[] {
  const out = new Set<string>();
  for (const u of [DEFAULT_LOCALIZATION_ENDPOINT, ...additional]) {
    const s = validateEndpointSyntax(u);
    if (s.status === "VALID_SYNTAX") out.add(s.canonical);
  }
  return [...out];
}

export function assessEndpoint(input: string, allowlist: readonly string[]): EndpointAssessment {
  const syntax = validateEndpointSyntax(input);
  const canonical = syntax.status === "VALID_SYNTAX" ? syntax.canonical : null;
  return {
    input,
    syntax,
    isDefault: input === DEFAULT_LOCALIZATION_ENDPOINT,
    locallyAllowlisted: canonical !== null && allowlist.includes(canonical),
    approvedForLiveExecution: false,
    liveExecutionBlockers: [
      "api.mode is \"disabled\"; no HTTP client exists (PHASE 06)",
      "BLK-001…BLK-006: overwrite-safe creation, verification, response schema, authentication, HTTP policy and lastModifiedId unresolved",
      "BLK-007: no verified trusted human approval channel",
    ],
    networkActivity: "none",
  };
}
