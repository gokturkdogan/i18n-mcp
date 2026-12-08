/**
 * Future EXECUTION authorization with single-use semantics (PHASE 07 foundation, ARCHITECTURE §6.5).
 *
 * An execution authorization can only be granted for a plan whose live-execution gate is READY — impossible before
 * the API blockers, the live transport and the PHASE 08 source patch exist (the gate type is BLOCKED-only today).
 * No production code path calls `grant`; a review confirmation never becomes an execution authorization. The store
 * exists so the single-use, binding and expiry rules are fixed and tested before any execution code is written.
 * Nothing here is ever returned to the agent or the view as a token.
 */

export interface ExecutionBinding {
  /** Distinct purposes (PHASE 08): an API submission authorization can never be consumed as a source write and vice versa. */
  purpose: "API_SUBMISSION" | "SOURCE_REPLACEMENT";
  sessionId: string;
  planFingerprint: string;
  bindingDigest: string;
  /** Exact source patch identity (PHASE 08). A missing patch can never be authorized. */
  sourcePatchId: string;
  apiContractEvidenceDigest: string;
}

export interface ReadyGate {
  status: "READY";
}

export function createExecutionAuthorizationStore(options: { ttlMs: number; now?: () => number }) {
  const now = options.now ?? Date.now;
  const grants = new Map<string, { binding: ExecutionBinding; expiresAt: number; consumed: boolean }>();
  const id = (b: Pick<ExecutionBinding, "purpose" | "sessionId" | "bindingDigest">): string => `${b.purpose}\u0000${b.sessionId}\u0000${b.bindingDigest}`;
  return {
    grant(binding: ExecutionBinding, gate: ReadyGate): void {
      if (gate.status !== "READY") throw new Error("execution authorization requires a READY gate");
      if (binding.sourcePatchId.length === 0) throw new Error("execution authorization requires an exact source patch identity");
      grants.set(id(binding), { binding: { ...binding }, expiresAt: now() + options.ttlMs, consumed: false });
    },
    /** Atomically consumes the authorization for exactly this binding; true at most once. */
    consume(binding: ExecutionBinding): boolean {
      const g = grants.get(id(binding));
      if (!g || g.consumed || g.expiresAt <= now()) return false;
      const b = g.binding;
      if (b.purpose !== binding.purpose || b.planFingerprint !== binding.planFingerprint || b.sourcePatchId !== binding.sourcePatchId || b.apiContractEvidenceDigest !== binding.apiContractEvidenceDigest) return false;
      g.consumed = true;
      return true;
    },
    /** Revokes every authorization of a session (any review change). */
    revokeSession(sessionId: string): void {
      for (const [k, g] of grants) if (g.binding.sessionId === sessionId) grants.delete(k);
    },
    size(): number {
      return grants.size;
    },
  };
}
