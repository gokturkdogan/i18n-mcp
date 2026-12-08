/**
 * Source replacement execution prerequisites (PHASE 08, REPLACEMENT_POLICY §9).
 *
 * The decision type is BLOCKED only: production source replacement is disabled in PHASE 08 (R7), and no production
 * code path can supply remote creation evidence under an established contract (BLK-001…003) or a trusted execution
 * authorization (BLK-007). The other prerequisites are evaluated exactly so their rules are fixed and tested before any
 * execution path exists. Nothing here accepts a caller-supplied value from an MCP tool.
 */

export interface RemoteCreationEvidence {
  /**
   * Where the evidence comes from. Only ESTABLISHED_CONTRACT can ever satisfy R3; agent statements, caller booleans,
   * copied or exported JSON, bare HTTP 2xx responses and synthetic test contracts never do.
   */
  provenance: "NONE" | "AGENT_STATEMENT" | "CALLER_BOOLEAN" | "MANUAL_EXPORT_UNVERIFIED" | "HTTP_2XX_ONLY" | "SYNTHETIC_TEST" | "ESTABLISHED_CONTRACT";
  /** Body hash of the request whose creation was verified (must be the payload plan body). */
  payloadSha256: string;
  /** The creation was performed under an atomic create-only guarantee (BLK-001). */
  createOnly: boolean;
  rows: Array<{ key: string; tenantId: number; storeId: number; state: "CREATED_VERIFIED" | "PRE_EXISTING" | "UNKNOWN" | "NOT_CHECKED"; tr: string | null; en: string | null }>;
}

export interface ReplacementAuthorizationEvidence {
  purpose: "SOURCE_REPLACEMENT" | "API_SUBMISSION" | "REVIEW_ONLY";
  replacementFingerprint: string;
  payloadFingerprint: string;
  candidateIds: string[];
  /** Single-use state as reported by the authorization store at consumption. */
  consumed: boolean;
}

export interface ReplacementGateInput {
  replacementValid: boolean;
  eligibility: "ELIGIBLE" | "PARTIALLY_ELIGIBLE" | "NOT_ELIGIBLE";
  plan: {
    fingerprint: string;
    payloadFingerprint: string;
    payloadSha256: string;
    candidateIds: readonly string[];
    entries: ReadonlyArray<{ key: string; tr: string; en: string }>;
    targets: ReadonlyArray<{ tenantId: number; storeId: number }>;
  };
  remote: RemoteCreationEvidence | null;
  authorization: ReplacementAuthorizationEvidence | null;
}

export interface ReplacementPrerequisite {
  id: string;
  title: string;
  status: "SATISFIED" | "NOT_SATISFIED";
  detail: string;
}

export interface ReplacementGateDecision {
  status: "BLOCKED";
  productionReplacementEnabled: false;
  prerequisites: ReplacementPrerequisite[];
  blockers: string[];
}

function remoteProblems(i: ReplacementGateInput): string[] {
  const r = i.remote;
  if (!r) return ["no remote creation evidence (manual export or copying JSON is not creation evidence)"];
  const out: string[] = [];
  if (r.provenance !== "ESTABLISHED_CONTRACT") out.push(`provenance ${r.provenance} can never verify creation (synthetic, exported, agent-stated or bare 2xx evidence is not accepted)`);
  if (!r.createOnly) out.push("creation was not performed under an atomic create-only guarantee (an existing record may have been overwritten — BLK-001)");
  if (r.payloadSha256 !== i.plan.payloadSha256) out.push("the evidence belongs to a different request body");
  const rows = new Map(r.rows.map((x) => [`${x.key}\u0000${x.tenantId}\u0000${x.storeId}`, x]));
  let missing = 0;
  let unverified = 0;
  let mismatched = 0;
  const conflicts = new Set<string>();
  for (const e of i.plan.entries) {
    for (const t of i.plan.targets) {
      const row = rows.get(`${e.key}\u0000${t.tenantId}\u0000${t.storeId}`);
      if (!row) missing += 1;
      else if (row.state === "PRE_EXISTING") conflicts.add(e.key);
      else if (row.state !== "CREATED_VERIFIED") unverified += 1;
      else if (row.tr !== e.tr || row.en !== e.en) mismatched += 1;
    }
  }
  if (missing) out.push(`${missing} key × brand record(s) without evidence (every selected brand must be verified)`);
  if (unverified) out.push(`${unverified} record(s) not verified as created`);
  if (mismatched) out.push(`${mismatched} record(s) with Turkish/English values different from the plan`);
  if (conflicts.size) out.push(`pre-existing remote record(s) for ${[...conflicts].join(", ")} — never reused or overwritten; a new key is required`);
  return out;
}

function authorizationProblems(i: ReplacementGateInput): string[] {
  const a = i.authorization;
  if (!a) return ["no trusted execution authorization (BLK-007); a review confirmation, tool argument or agent statement never authorizes a source write"];
  if (a.purpose === "REVIEW_ONLY") return ["a PHASE 07 review-only confirmation is not an execution authorization"];
  if (a.purpose !== "SOURCE_REPLACEMENT") return [`an authorization for ${a.purpose} cannot authorize a source write`];
  const out: string[] = [];
  if (a.consumed) out.push("the authorization was already consumed (single use; replay rejected)");
  if (a.replacementFingerprint !== i.plan.fingerprint) out.push("the authorization is bound to a different source patch");
  if (a.payloadFingerprint !== i.plan.payloadFingerprint) out.push("the authorization is bound to a different payload plan");
  if (a.candidateIds.length !== i.plan.candidateIds.length || a.candidateIds.some((c, k) => c !== i.plan.candidateIds[k])) out.push("the authorization is bound to a different candidate selection");
  return out;
}

export function evaluateReplacementGate(i: ReplacementGateInput): ReplacementGateDecision {
  const p = (id: string, title: string, problems: string[], ok: string): ReplacementPrerequisite => ({ id, title, status: problems.length ? "NOT_SATISFIED" : "SATISFIED", detail: problems.length ? problems.join("; ") : ok });
  const prerequisites: ReplacementPrerequisite[] = [
    p("R1", "Current, fully revalidated replacement plan", i.replacementValid ? [] : ["replacement plan is stale, superseded, expired or not revalidated"], "revalidated"),
    p("R2", "Every selected occurrence has an exact supported edit", i.eligibility === "ELIGIBLE" ? [] : [`eligibility ${i.eligibility}: narrow blocked occurrences out of the review first`], "all selected occurrences replaceable"),
    p("R3", "Verified remote creation for every key and selected brand (create-only, established contract)", remoteProblems(i), "verified"),
    p("R4", "Trusted execution authorization for SOURCE_REPLACEMENT bound to the exact patch", authorizationProblems(i), "valid, unconsumed"),
    p("R5", "API contract blockers resolved (BLK-001…BLK-006)", ["BLK-001…BLK-006 are open"], "resolved"),
    p("R6", "Trusted confirmation verified in the actual host (BLK-007)", ["BLK-007 is open"], "verified"),
    p("R7", "Production source replacement enabled", ["production source replacement is DISABLED in PHASE 08"], "enabled"),
  ];
  return { status: "BLOCKED", productionReplacementEnabled: false, prerequisites, blockers: prerequisites.filter((x) => x.status === "NOT_SATISFIED").map((x) => `${x.id} ${x.title}: ${x.detail}`) };
}
