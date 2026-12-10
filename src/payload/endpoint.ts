/**
 * Localization API endpoint model (API_CONTRACT.md).
 *
 * Four separate questions, never conflated:
 *   1. editable input  — any text the user typed (may be empty in Manual Export Mode);
 *   2. syntax          — a well-formed absolute http(s) URL without credentials or fragment;
 *   3. local allowlist — the canonical URL is the compiled-in owner default or listed in the owner-controlled
 *                        destinations file (API_CONTRACT); tool input, repository content and the agent cannot extend it;
 *   4. execution       — only via Send Request in the browser review under the owner activation policy.
 *
 * Pure parsing only (WHATWG URL): no DNS lookup, connection, HEAD request or any other network activity. Network
 * access lives only in `src/api/http-transport.ts`.
 */

/**
 * Owner-provided default destination (internal TEST environment), exact capitalization and path.
 * This file is the only place in src/ allowed to name this host (static test in side-effects.test.ts).
 */
export const DEFAULT_LOCALIZATION_ENDPOINT = "http://test.internal.api.beymen.com/localization-api/api/Localization/bulkupsert";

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
  if (url.protocol === "http:") warnings.push("plain HTTP: allowed only for an authorized destination");
  if (url.search !== "") warnings.push("query string present");
  return { status: "VALID_SYNTAX", canonical: url.href, scheme: url.protocol === "https:" ? "https" : "http", host: url.hostname, canonicalDiffersFromInput: url.href !== input, warnings };
}
