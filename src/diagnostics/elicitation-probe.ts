import { randomUUID } from "node:crypto";
import { ProtocolError, ProtocolErrorCode, SdkError, SdkErrorCode, type ClientCapabilities } from "@modelcontextprotocol/server";
import type { ElicitationOutcome } from "./observations.js";

/**
 * Harmless elicitation experiment (BLK-007 evidence gathering).
 *
 * The result only describes what happened. It is never stored as, or
 * converted into, an authorization for anything. PHASE 01 has no mutation
 * code path that could consume it.
 */

export const CONFIRM_FIELD = "confirmDiagnostic";

const INVALID_PARAMS: number = ProtocolErrorCode.InvalidParams;
const METHOD_NOT_FOUND: number = ProtocolErrorCode.MethodNotFound;

export interface ElicitationProbeResult {
  [key: string]: unknown;
  probeId: string;
  outcome: ElicitationOutcome;
  /** The boolean value returned for the confirmation field, when accepted with valid content. */
  confirmValue: boolean | null;
  detail: string;
  authorization: "none";
}

/** Minimal shape of the SDK's elicitInput so tests and tools share one implementation. */
export type ElicitFn = (
  params: {
    mode: "form";
    message: string;
    requestedSchema: {
      type: "object";
      properties: Record<string, { type: "boolean"; title: string; description: string; default: boolean }>;
      required: string[];
    };
  },
  options: { timeout: number },
) => Promise<{ action: string; content?: Record<string, unknown> | undefined }>;

export function elicitationFormSupported(caps: ClientCapabilities | undefined): boolean {
  const e = caps?.elicitation as Record<string, unknown> | undefined;
  if (!e) return false;
  // Per spec, an empty elicitation object means form support (pre-mode clients).
  return Object.keys(e).length === 0 || e.form !== undefined;
}

export async function runElicitationProbe(options: {
  clientCapabilities: ClientCapabilities | undefined;
  elicit: ElicitFn;
  timeoutMs: number;
  message: string;
}): Promise<ElicitationProbeResult> {
  const probeId = randomUUID();
  const base = { probeId, confirmValue: null, authorization: "none" as const };

  if (!elicitationFormSupported(options.clientCapabilities)) {
    return { ...base, outcome: "unsupported", detail: "The client did not advertise form elicitation; no request was sent." };
  }

  let result: { action: string; content?: Record<string, unknown> | undefined };
  try {
    result = await options.elicit(
      {
        mode: "form",
        message: `${options.message}\n\nProbe ID: ${probeId}`,
        requestedSchema: {
          type: "object",
          properties: {
            [CONFIRM_FIELD]: {
              type: "boolean",
              title: "I can see this diagnostic confirmation dialog",
              description: "Harmless test. Nothing is sent or changed regardless of your answer.",
              default: false,
            },
          },
          required: [CONFIRM_FIELD],
        },
      },
      { timeout: options.timeoutMs },
    );
  } catch (error) {
    if (error instanceof SdkError && error.code === SdkErrorCode.RequestTimeout) {
      return { ...base, outcome: "timed_out", detail: `No response within ${options.timeoutMs} ms.` };
    }
    if (error instanceof SdkError && error.code === SdkErrorCode.InvalidResult) {
      return { ...base, outcome: "invalid", detail: "The client's response failed protocol validation." };
    }
    // The SDK validates accepted content against the requested schema (and
    // client SDKs validate their own results) and reports violations as
    // InvalidParams: a malformed response, never an approval.
    if (error instanceof ProtocolError && error.code === INVALID_PARAMS) {
      return { ...base, outcome: "invalid", detail: `Malformed elicitation response: ${error.message}` };
    }
    if (error instanceof ProtocolError && error.code === METHOD_NOT_FOUND) {
      return { ...base, outcome: "unsupported", detail: "The client advertised elicitation but rejected the request as unknown." };
    }
    if (error instanceof ProtocolError || error instanceof SdkError) {
      return { ...base, outcome: "unknown", detail: `Elicitation failed: ${error.message}` };
    }
    throw error;
  }

  switch (result.action) {
    case "accept": {
      const value = result.content?.[CONFIRM_FIELD];
      if (typeof value !== "boolean") {
        return { ...base, outcome: "invalid", detail: `Accepted, but '${CONFIRM_FIELD}' was missing or not a boolean.` };
      }
      return { ...base, outcome: "accepted", confirmValue: value, detail: `Accepted with ${CONFIRM_FIELD}=${String(value)}.` };
    }
    case "decline":
      return { ...base, outcome: "declined", detail: "The user declined." };
    case "cancel":
      return { ...base, outcome: "cancelled", detail: "The dialog was cancelled or dismissed." };
    default:
      return { ...base, outcome: "invalid", detail: "Unrecognized elicitation action." };
  }
}
