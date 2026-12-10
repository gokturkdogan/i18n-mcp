/**
 * In-memory record of what this server has actually observed on the current connection. Used to distinguish
 * "advertised" from "observed" capabilities. Nothing here is persisted, and nothing here is ever treated as
 * authorization.
 */

export interface Observations {
  /** Reads of the review app resource (MCP Apps evidence). */
  appResourceReads: number;
  lastAppResourceReadAt: string | null;
  roots: { status: "ok" | "error" | "timeout"; count: number; at: string } | null;
}

export function createObservations(): Observations {
  return { appResourceReads: 0, lastAppResourceReadAt: null, roots: null };
}
