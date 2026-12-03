/**
 * In-memory record of what this server has actually observed on the current
 * connection. Used to distinguish "advertised" from "observed" capabilities.
 * Nothing here is persisted, and nothing here is ever treated as authorization.
 */

export type ElicitationOutcome = "accepted" | "declined" | "cancelled" | "timed_out" | "unsupported" | "invalid" | "unknown";

export interface ElicitationObservation {
  probeId: string;
  source: "approval-probe" | "app-probe";
  outcome: ElicitationOutcome;
  at: string;
}

export interface Observations {
  appResourceReads: number;
  lastAppResourceReadAt: string | null;
  appActionCalls: number;
  lastAppActionAt: string | null;
  elicitations: ElicitationObservation[];
  roots: { status: "ok" | "error" | "timeout"; count: number; at: string } | null;
}

const MAX_ELICITATIONS = 20;

export function createObservations(): Observations {
  return {
    appResourceReads: 0,
    lastAppResourceReadAt: null,
    appActionCalls: 0,
    lastAppActionAt: null,
    elicitations: [],
    roots: null,
  };
}

export function recordElicitation(obs: Observations, entry: ElicitationObservation): void {
  obs.elicitations.push(entry);
  if (obs.elicitations.length > MAX_ELICITATIONS) obs.elicitations.shift();
}
