import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_LOCALIZATION_ENDPOINT, validateEndpointSyntax, type EndpointSyntax } from "../payload/endpoint.js";

/**
 * Destination authorization (PHASE 06, resolves OD-041 at the foundation level; API_CONTRACT.md §6).
 *
 * Four levels, never conflated:
 *   1. entered            — text supplied by the developer (tool input / future UI field);
 *   2. syntax-valid       — PHASE 03.1 URL validation (no credentials, no fragment, http/https only);
 *   3. allowlisted        — the canonical URL is the compiled-in owner default OR is listed in the OWNER-CONTROLLED
 *                           local destinations file `<user config dir>/localization-mcp/authorized-destinations.json`
 *                           (outside every repository; regular file, not a symlink, owned by the current user, not
 *                           group/world-writable, ≤ 16 KiB, strict schema). Editing it needs no rebuild.
 *   4. approved for live  — only per execution: the host-confirmed, single-use API_SUBMISSION authorization displays
 *                           and binds the exact destination. The file is a NARROWING filter, not an authorization: the
 *                           agent can run terminal commands, so a mutable file can never by itself be trusted approval.
 * Plain HTTP (activation, owner decision; resolves BLK-005): authorized for the compiled-in owner default destination,
 * and for a destinations-file entry only with an explicit `allowInsecureHttp: true`. Never for any other URL. Pure file
 * reading and URL parsing only here — the connection-boundary checks live in `http-transport.ts`.
 */

export const DESTINATIONS_FILE = "authorized-destinations.json";
const MAX_FILE_BYTES = 16 * 1024;
const MAX_ENTRIES = 20;

export interface DestinationPolicy {
  filePath: string;
  fileStatus: "ABSENT" | "LOADED" | "REJECTED";
  problems: string[];
  /** SHA-256 of the file bytes (null when absent/rejected): bound into plan validation. */
  digest: string | null;
  entries: Array<{ canonical: string; allowInsecureHttp: boolean }>;
}

export function loadDestinationPolicy(configDir: string, platform: NodeJS.Platform = process.platform, uid: number | null = typeof process.getuid === "function" ? process.getuid() : null): DestinationPolicy {
  const filePath = join(configDir, DESTINATIONS_FILE);
  const rejected = (problems: string[]): DestinationPolicy => ({ filePath, fileStatus: "REJECTED", problems, digest: null, entries: [] });
  let st;
  try {
    st = lstatSync(filePath);
  } catch {
    return { filePath, fileStatus: "ABSENT", problems: [], digest: null, entries: [] };
  }
  if (st.isSymbolicLink()) return rejected(["is a symbolic link"]);
  if (!st.isFile()) return rejected(["is not a regular file"]);
  if (st.size > MAX_FILE_BYTES) return rejected([`larger than ${MAX_FILE_BYTES} bytes`]);
  if (platform === "win32" || uid === null) return rejected(["ownership and permissions cannot be verified on this platform (fail closed)"]);
  if (st.uid !== uid) return rejected(["not owned by the current user"]);
  if ((st.mode & 0o022) !== 0) return rejected(["group- or world-writable (use chmod 600)"]);
  const bytes = readFileSync(filePath);
  let data: unknown;
  try {
    data = JSON.parse(bytes.toString("utf8")) as unknown;
  } catch {
    return rejected(["not valid JSON"]);
  }
  const problems: string[] = [];
  const obj = data as { version?: unknown; destinations?: unknown };
  if (data === null || typeof data !== "object" || Array.isArray(data)) return rejected(["must be an object { version: 1, destinations: [...] }"]);
  const extra = Object.keys(obj).filter((k) => k !== "version" && k !== "destinations");
  if (obj.version !== 1) problems.push("version must be 1");
  if (extra.length) problems.push(`unknown fields: ${extra.join(", ")}`);
  if (!Array.isArray(obj.destinations)) return rejected([...problems, "destinations must be an array"]);
  if (obj.destinations.length > MAX_ENTRIES) problems.push(`more than ${MAX_ENTRIES} destinations`);
  const entries: DestinationPolicy["entries"] = [];
  for (const [i, d] of (obj.destinations as unknown[]).entries()) {
    if (d === null || typeof d !== "object" || Array.isArray(d)) {
      problems.push(`destinations[${i}] must be an object`);
      continue;
    }
    const e = d as { url?: unknown; allowInsecureHttp?: unknown; note?: unknown };
    const unknownFields = Object.keys(e).filter((k) => !["url", "allowInsecureHttp", "note"].includes(k));
    if (unknownFields.length) problems.push(`destinations[${i}] unknown fields: ${unknownFields.join(", ")}`);
    if (typeof e.url !== "string") {
      problems.push(`destinations[${i}].url must be a string`);
      continue;
    }
    if (e.allowInsecureHttp !== undefined && typeof e.allowInsecureHttp !== "boolean") problems.push(`destinations[${i}].allowInsecureHttp must be a boolean`);
    const s = validateEndpointSyntax(e.url);
    if (s.status !== "VALID_SYNTAX") {
      problems.push(`destinations[${i}].url invalid: ${s.status === "INVALID" ? s.reasons.join("; ") : "empty"}`);
      continue;
    }
    if (s.canonical !== e.url) problems.push(`destinations[${i}].url must be written in canonical form (${s.canonical})`);
    if (s.scheme === "http" && e.allowInsecureHttp !== true) problems.push(`destinations[${i}] uses plain HTTP without "allowInsecureHttp": true`);
    entries.push({ canonical: s.canonical, allowInsecureHttp: e.allowInsecureHttp === true });
  }
  if (problems.length) return rejected(problems);
  return { filePath, fileStatus: "LOADED", problems: [], digest: createHash("sha256").update(bytes).digest("hex"), entries };
}

export interface DestinationEvaluation {
  entered: string | null;
  syntax: EndpointSyntax | null;
  canonical: string | null;
  isDefault: boolean;
  allowlisted: boolean;
  allowlistSource: "COMPILED_IN_OWNER_DEFAULT" | "OWNER_DESTINATIONS_FILE" | null;
  transport: "HTTPS" | "PLAIN_HTTP" | null;
  /** HTTPS, or plain HTTP for the compiled-in owner default / an owner file entry with allowInsecureHttp. */
  transportAcceptable: boolean;
  approvedForLiveExecution: false;
  policy: { fileStatus: DestinationPolicy["fileStatus"]; problems: string[]; digest: string | null };
  blockers: string[];
  networkActivity: "none";
}

export function evaluateDestination(entered: string | null, policy: DestinationPolicy): DestinationEvaluation {
  const syntax = entered === null ? null : validateEndpointSyntax(entered);
  const canonical = syntax?.status === "VALID_SYNTAX" ? syntax.canonical : null;
  const defaultCanonical = (validateEndpointSyntax(DEFAULT_LOCALIZATION_ENDPOINT) as Extract<EndpointSyntax, { status: "VALID_SYNTAX" }>).canonical;
  const fileEntry = canonical === null ? undefined : policy.entries.find((e) => e.canonical === canonical);
  const allowlistSource = canonical === null ? null : canonical === defaultCanonical ? "COMPILED_IN_OWNER_DEFAULT" : fileEntry ? "OWNER_DESTINATIONS_FILE" : null;
  const transport = syntax?.status === "VALID_SYNTAX" ? (syntax.scheme === "https" ? "HTTPS" : "PLAIN_HTTP") : null;
  const blockers: string[] = [];
  if (entered === null) blockers.push("no destination entered");
  else if (canonical === null) blockers.push(`destination syntax invalid: ${syntax?.status === "INVALID" ? syntax.reasons.join("; ") : "empty"}`);
  else if (!allowlistSource) blockers.push(`destination is not allowlisted (compiled-in owner default or the owner destinations file ${policy.fileStatus === "REJECTED" ? `— file REJECTED: ${policy.problems.join("; ")}` : policy.fileStatus === "ABSENT" ? "— file absent" : ""})`.trim());
  const httpAuthorized = transport === "PLAIN_HTTP" && (allowlistSource === "COMPILED_IN_OWNER_DEFAULT" || (allowlistSource === "OWNER_DESTINATIONS_FILE" && fileEntry?.allowInsecureHttp === true));
  if (transport === "PLAIN_HTTP" && allowlistSource && !httpAuthorized) blockers.push("plain HTTP is authorized only for the owner default destination or an owner file entry with allowInsecureHttp");
  return {
    entered,
    syntax,
    canonical,
    isDefault: entered === DEFAULT_LOCALIZATION_ENDPOINT,
    allowlisted: allowlistSource !== null,
    allowlistSource,
    transport,
    transportAcceptable: transport === "HTTPS" || httpAuthorized,
    approvedForLiveExecution: false,
    policy: { fileStatus: policy.fileStatus, problems: [...policy.problems], digest: policy.digest },
    blockers,
    networkActivity: "none",
  };
}

/** Addresses the transport must refuse even for an allowlisted host name (metadata, unspecified, link-local). */
export function forbiddenResolvedAddress(address: string): boolean {
  const a = address.toLowerCase();
  return a === "0.0.0.0" || a === "::" || a.startsWith("169.254.") || a.startsWith("fe80:") || a === "100.100.100.200" || a === "fd00:ec2::254";
}
