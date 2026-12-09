import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { API_CONTRACT_EVIDENCE, evaluateExecutionGate, missingApiEvidence, type GateInput } from "../../src/api/contract.js";
import { DESTINATIONS_FILE, evaluateDestination, forbiddenResolvedAddress, loadDestinationPolicy } from "../../src/api/destination.js";
import { notChecked, verifyRemoteKeys } from "../../src/api/remote.js";
import { DEFAULT_LOCALIZATION_ENDPOINT } from "../../src/payload/endpoint.js";
import { createPlanStore, type PayloadPlanEvidence } from "../../src/payload/plan-store.js";
import { makeTempDir } from "../helpers/temp-repo.js";
import { syntheticVerifier } from "../helpers/synthetic-api.js";

const dir = (): string => makeTempDir("lmcp-dest-");
function owner(content: unknown, mode = 0o600): string {
  const d = dir();
  const p = join(d, DESTINATIONS_FILE);
  writeFileSync(p, typeof content === "string" ? content : JSON.stringify(content));
  chmodSync(p, mode);
  return d;
}

describe("REQ-API-014 destination levels: entered → syntax → allowlisted → approved (OD-041)", () => {
  it("AC-134 the exact owner default is allowlisted (compiled in) and its plain HTTP is authorized (owner decision, BLK-005 resolved); nothing is approved without the per-execution host dialog", () => {
    const e = evaluateDestination(DEFAULT_LOCALIZATION_ENDPOINT, loadDestinationPolicy(dir()));
    expect(e).toMatchObject({ isDefault: true, allowlisted: true, allowlistSource: "COMPILED_IN_OWNER_DEFAULT", transport: "PLAIN_HTTP", transportAcceptable: true, approvedForLiveExecution: false, networkActivity: "none", blockers: [] });
    // Another plain-HTTP URL on the same host is NOT authorized.
    expect(evaluateDestination(DEFAULT_LOCALIZATION_ENDPOINT.replace("bulkupsert", "other"), loadDestinationPolicy(dir()))).toMatchObject({ allowlisted: false, transportAcceptable: false });
  });

  it("valid custom syntax is not authorization; unsupported protocols and embedded credentials are invalid", () => {
    const none = loadDestinationPolicy(dir());
    expect(none.fileStatus).toBe("ABSENT");
    expect(evaluateDestination("https://l10n.example.invalid/api/bulkupsert", none)).toMatchObject({ syntax: { status: "VALID_SYNTAX" }, allowlisted: false, transportAcceptable: true, approvedForLiveExecution: false });
    for (const bad of ["ftp://l10n.example.invalid/x", "https://user:pw@l10n.example.invalid/x", "file:///etc/passwd", "https://l10n.example.invalid/x#frag", "javascript:alert(1)"]) {
      expect(evaluateDestination(bad, none).syntax?.status, bad).toBe("INVALID");
      expect(evaluateDestination(bad, none).allowlisted, bad).toBe(false);
    }
  });

  it("the owner destinations file allowlists exact canonical URLs only (no host or prefix wildcard, no substitution)", () => {
    const d = owner({ version: 1, destinations: [{ url: "https://l10n.example.invalid/api/bulkupsert", note: "staging" }] });
    const p = loadDestinationPolicy(d);
    expect(p).toMatchObject({ fileStatus: "LOADED", entries: [{ canonical: "https://l10n.example.invalid/api/bulkupsert", allowInsecureHttp: false }] });
    expect(p.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(evaluateDestination("https://l10n.example.invalid/api/bulkupsert", p)).toMatchObject({ allowlisted: true, allowlistSource: "OWNER_DESTINATIONS_FILE", approvedForLiveExecution: false });
    for (const sub of ["https://l10n.example.invalid/api/bulkupsert/x", "https://l10n.example.invalid:8443/api/bulkupsert", "http://l10n.example.invalid/api/bulkupsert", "https://evil.example.invalid/api/bulkupsert", "https://l10n.example.invalid.evil.example/api/bulkupsert"]) {
      expect(evaluateDestination(sub, p).allowlisted, sub).toBe(false);
    }
  });

  it("an unsafe or malformed destinations file is REJECTED (fail closed): permissions, symlink, platform, schema, plain HTTP without opt-in", () => {
    expect(loadDestinationPolicy(owner({ version: 1, destinations: [{ url: "https://a.example.invalid/x" }] }, 0o666))).toMatchObject({ fileStatus: "REJECTED", problems: [expect.stringMatching(/writable/)] });
    const real = owner({ version: 1, destinations: [] });
    const linked = dir();
    symlinkSync(join(real, DESTINATIONS_FILE), join(linked, DESTINATIONS_FILE));
    expect(loadDestinationPolicy(linked)).toMatchObject({ fileStatus: "REJECTED", problems: ["is a symbolic link"] });
    expect(loadDestinationPolicy(real, "win32").fileStatus).toBe("REJECTED");
    expect(loadDestinationPolicy(real, "darwin", 999_999).problems).toEqual(["not owned by the current user"]);
    expect(loadDestinationPolicy(owner("{ not json")).problems).toEqual(["not valid JSON"]);
    expect(loadDestinationPolicy(owner({ version: 1, destinations: [{ url: "http://a.example.invalid/x" }] })).problems.join(" ")).toMatch(/allowInsecureHttp/);
    expect(loadDestinationPolicy(owner({ version: 1, destinations: [{ url: "HTTPS://A.example.invalid/x" }] })).problems.join(" ")).toMatch(/canonical/);
    expect(loadDestinationPolicy(owner({ version: 1, approveAll: true, destinations: [] })).problems.join(" ")).toMatch(/unknown fields: approveAll/);
    const sub = dir();
    mkdirSync(join(sub, DESTINATIONS_FILE));
    expect(loadDestinationPolicy(sub).problems).toEqual(["is not a regular file"]);
    // Activation (owner, resolves BLK-005): plain HTTP is authorized for the owner default and for an explicitly opted-in
    // owner file entry only — never for a URL that is not allowlisted.
    const http = loadDestinationPolicy(owner({ version: 1, destinations: [{ url: "http://a.example.invalid/x", allowInsecureHttp: true }] }));
    expect(evaluateDestination("http://a.example.invalid/x", http)).toMatchObject({ allowlisted: true, transport: "PLAIN_HTTP", transportAcceptable: true, approvedForLiveExecution: false });
    expect(evaluateDestination("http://other.example.invalid/x", http)).toMatchObject({ allowlisted: false, transportAcceptable: false });
  });

  it("a future live transport must refuse metadata, unspecified and link-local addresses even for allowlisted names", () => {
    expect(["169.254.169.254", "0.0.0.0", "::", "fe80::1", "fd00:ec2::254"].every(forbiddenResolvedAddress)).toBe(true);
    expect(["10.20.30.40", "192.168.1.10"].some(forbiddenResolvedAddress)).toBe(false);
  });
});

const READY: GateInput = {
  workflowMode: "DIRECT_API_SUBMISSION",
  planCurrent: true,
  evidenceValid: true,
  reservationsValid: true,
  localConflictsResolved: true,
  contract: API_CONTRACT_EVIDENCE.map((c) => ({ ...c, status: "KNOWN_FROM_OWNER" as const })),
  destination: { authorized: true, transportAcceptable: true },
  durableRecords: true,
  bodyVerified: true,
};
const unmet = (i: GateInput) => evaluateExecutionGate(i).prerequisites.filter((p) => p.status === "NOT_SATISFIED").map((p) => p.id);

describe("REQ-API-015 direct-submission gate (activation: owner contract; the host dialog is still required at execution)", () => {
  it("AC-134 READY only when plan, evidence, owner contract, allowlisted destination with authorized transport, durable records and the body are all satisfied", () => {
    expect(evaluateExecutionGate(READY)).toMatchObject({ status: "READY", blockers: [] });
    expect(evaluateExecutionGate({ ...READY, contract: API_CONTRACT_EVIDENCE }).status).toBe("READY"); // the owner contract as shipped
  });

  it("AC-134 superseded requirements (lookup, create-only, read-back, attribution) never block; every remaining prerequisite does", () => {
    for (const id of ["lookup", "createOnly", "readBack", "creationAttribution", "remoteUniqueness"]) expect(API_CONTRACT_EVIDENCE.find((c) => c.id === id)).toMatchObject({ status: "SUPERSEDED_BY_OWNER", requiredForExecution: false });
    expect(unmet({ ...READY, planCurrent: false })).toEqual(["P1"]);
    expect(unmet({ ...READY, evidenceValid: false, reservationsValid: false, localConflictsResolved: false })).toEqual(["P2", "P3", "P4"]);
    const noAuthDecision = { ...READY, contract: READY.contract.map((c) => (c.id === "authentication" ? { ...c, status: "UNKNOWN" as const } : c)) };
    expect(unmet(noAuthDecision)).toEqual(["P5"]);
    expect(unmet({ ...READY, workflowMode: "MANUAL_EXPORT", destination: null })).toEqual(["P6"]);
    expect(unmet({ ...READY, destination: { authorized: false, transportAcceptable: true } })).toEqual(["P6"]);
    expect(unmet({ ...READY, destination: { authorized: true, transportAcceptable: false } })).toEqual(["P6"]);
    expect(unmet({ ...READY, durableRecords: false })).toEqual(["P7"]);
    expect(unmet({ ...READY, bodyVerified: false })).toEqual(["P8"]);
  });

  it("AC-134 the owner checklist lists only what is still unknown (error schema, two-language response, partial success, timeouts, limits)", () => {
    const m = missingApiEvidence();
    expect(m).toHaveLength(5);
    expect(m.join("\n")).toMatch(/Error \/ failure response schema.*BLK-003/);
    expect(m.join("\n")).toMatch(/TR \+ EN request/);
    expect(m.join("\n")).not.toMatch(/create-only|Authentication|lastModifiedId/);
  });
});

describe("REQ-API-016 remote key verification interface (synthetic verifiers only)", () => {
  const targets = [
    { tenantId: 1, storeId: 1 },
    { tenantId: 2, storeId: 3 },
  ];
  it("no verifier → NOT_CHECKED for every key × tenant/store", async () => {
    const r = await verifyRemoteKeys(null, ["a.b", "c.d"], targets);
    expect(r).toMatchObject({ status: "NOT_CHECKED", provenance: "NONE" });
    expect(r.results).toHaveLength(4);
    expect(notChecked(["a.b"], targets).results.every((x) => x.state === "NOT_CHECKED")).toBe(true);
  });

  it("an existing key in ANY selected scope is a conflict (new key required); missing rows are UNKNOWN; absence never authorizes", async () => {
    const exists = await verifyRemoteKeys(syntheticVerifier((k, t, s) => (k === "c.d" && t === 2 && s === 3 ? "EXISTS" : "ABSENT")), ["a.b", "c.d"], targets);
    expect(exists).toMatchObject({ status: "EXISTS", conflicts: ["c.d"] });
    expect(exists.note).toMatch(/NEW compliant keys/);
    expect((await verifyRemoteKeys(syntheticVerifier((_k, t) => (t === 2 ? "OMIT" : "ABSENT")), ["a.b"], targets)).status).toBe("UNKNOWN");
    const absent = await verifyRemoteKeys(syntheticVerifier(() => "ABSENT"), ["a.b"], targets);
    expect(absent).toMatchObject({ status: "VERIFIED_ABSENT", provenance: "SYNTHETIC_TEST" });
    expect(absent.note).toMatch(/does NOT authorize an upsert/);
  });
});

function planEvidence(root: string, draftId: string): PayloadPlanEvidence {
  return {
    repository: { root, commonDir: `${root}/.git` },
    draft: { draftId, revision: 1, fingerprint: "f", status: "LOCALLY_VALIDATED" },
    extraction: { extractionId: "e", fingerprint: "ef", coverage: "COMPLETE", consumptionMode: "COMPLETE_FOR_SUPPORTED_FILES" },
    scope: { scopeId: "s", fingerprint: "sf" },
    profile: { profileId: "p", fingerprint: "pf" },
    workflowMode: "MANUAL_EXPORT",
    brands: [],
    tags: ["atlas"],
    entries: [],
    candidateIds: [],
    json: "[]",
    sha256: "x",
    payload: [],
    counts: { logicalKeys: 0, brands: 0, records: 0, languageValues: 0, tags: 1, bytes: 2 },
    destination: null,
    endpointIgnored: null,
    localValidation: { status: "LOCALLY_VALIDATED", detail: "" },
    remoteVerification: notChecked([], []),
    reviewRequirements: [],
    exportInfo: { available: true, warnings: [] },
    gate: evaluateExecutionGate({ ...READY, contract: API_CONTRACT_EVIDENCE }),
  };
}

describe("REQ-API-017 payload plan store (immutable, bounded, superseding, repository-isolated)", () => {
  it("plans are frozen; a newer plan of the same draft supersedes older ones only in the same repository; retention is bounded", () => {
    let t = 0;
    const store = createPlanStore({ maxPlans: 3, ttlMs: 1_000, now: () => t });
    const a = store.create(planEvidence("/repo-a", "d1"), "fp1");
    expect(Object.isFrozen(a) && Object.isFrozen(a.gate)).toBe(true);
    const other = store.create(planEvidence("/repo-b", "d1"), "fp2");
    expect(store.invalidation(a.planId)).toBeNull(); // other repository: no effect
    const b = store.create(planEvidence("/repo-a", "d1"), "fp3");
    expect(store.invalidation(a.planId)?.reasons[0]?.code).toBe("SUPERSEDED_BY_NEWER_PLAN");
    expect(store.invalidation(b.planId)).toBeNull();
    expect(store.invalidation(other.planId)).toBeNull();
    store.create(planEvidence("/repo-c", "d9"), "fp4");
    expect(store.size()).toBe(3);
    expect(store.lookup(a.planId)).toEqual({ ok: false, reason: "EXPIRED" });
    t = 5_000;
    expect(store.lookup(b.planId)).toEqual({ ok: false, reason: "EXPIRED" });
    expect(store.lookup("nope")).toEqual({ ok: false, reason: "MALFORMED_ID" });
  });
});
