import { randomUUID } from "node:crypto";

/**
 * Repository-level operation coordination (PHASE 09 §12).
 *
 * In-process only: one holder per canonical repository identity (Git common directory), explicit acquisition with a
 * random owner token and explicit release by that token; no expiry, no stealing, no caller-supplied lock paths, no files
 * anywhere (in particular none in the target repository and no Git lock files). A crash releases everything because the
 * state dies with the process. Cross-process coordination (two MCP server processes on the same repository) is NOT
 * established: it would need owner-local lock files in an approved state directory (OD-016) — recorded as BLK-009.
 * A lock never prevents editors or other processes from changing files: write-boundary identity checks stay mandatory.
 */

export interface Holder {
  token: string;
  operationId: string;
  purpose: "API_SUBMISSION" | "SOURCE_REPLACEMENT";
  since: string;
}

export function createRepositoryCoordinator(now: () => number = Date.now) {
  const held = new Map<string, Holder>();
  return {
    acquire(repositoryKey: string, operationId: string, purpose: Holder["purpose"]): { ok: true; token: string } | { ok: false; heldBy: Omit<Holder, "token"> } {
      const h = held.get(repositoryKey);
      if (h) return { ok: false, heldBy: { operationId: h.operationId, purpose: h.purpose, since: h.since } };
      const token = randomUUID();
      held.set(repositoryKey, { token, operationId, purpose, since: new Date(now()).toISOString() });
      return { ok: true, token };
    },
    /** Releases only with the exact owner token; a wrong token never releases (no stealing). */
    release(repositoryKey: string, token: string): boolean {
      const h = held.get(repositoryKey);
      if (!h || h.token !== token) return false;
      held.delete(repositoryKey);
      return true;
    },
    holder(repositoryKey: string): Omit<Holder, "token"> | null {
      const h = held.get(repositoryKey);
      return h ? { operationId: h.operationId, purpose: h.purpose, since: h.since } : null;
    },
  };
}

export type RepositoryCoordinator = ReturnType<typeof createRepositoryCoordinator>;
