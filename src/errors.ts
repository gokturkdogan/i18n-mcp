import { randomUUID } from "node:crypto";
import type { CallToolResult } from "@modelcontextprotocol/server";
import type { Logger } from "./logging/logger.js";

/** Typed error codes shared by all tools (MCP_TOOL_CONTRACTS.md). */
export const ERROR_CODES = [
  "CONFIG_INVALID",
  "INVALID_INPUT",
  "CAPABILITY_UNSUPPORTED",
  "WORKSPACE_NOT_SPECIFIED",
  "WORKSPACE_INVALID",
  "WORKSPACE_AMBIGUOUS",
  "WORKSPACE_FORBIDDEN",
  "PATH_ESCAPE",
  "GIT_UNAVAILABLE",
  "DIAGNOSTIC_TIMEOUT",
  "SCOPE_NOT_FOUND",
  "SCOPE_STALE",
  "SCOPE_BUSY",
  "SCOPE_EXPANSION_REJECTED",
  "PROFILE_NOT_FOUND",
  "PROFILE_REPOSITORY_MISMATCH",
  "STALE_REVISION",
  "PROFILE_STALE",
  "PROFILE_SCOPE_MISMATCH",
  "EXTRACTION_NOT_FOUND",
  "EXTRACTION_STALE",
  "EXTRACTION_EXPANSION_REJECTED",
  "DRAFT_NOT_FOUND",
  "DRAFT_STALE",
  "DRAFT_PROPOSAL_REJECTED",
  "PLAN_NOT_FOUND",
  "PLAN_NOT_READY",
  "REVIEW_SESSION_NOT_FOUND",
  "REVIEW_STALE",
  "NO_ELIGIBLE_OCCURRENCES",
  "BROWSER_REVIEW_UNAVAILABLE",
  "EXECUTION_IN_PROGRESS",
  "REPLACEMENT_PLAN_NOT_FOUND",
  "OPERATION_NOT_FOUND",
  "OPERATION_EXISTS",
  "OPERATION_LIMIT",
  "USER_CANCELLED",
  "TRANSPORT_FAILURE",
  "INTERNAL_ERROR",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export class LocalizationMcpError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown> | undefined;
  readonly retryable: boolean;

  constructor(code: ErrorCode, message: string, options: { details?: Record<string, unknown>; retryable?: boolean } = {}) {
    super(message);
    this.name = "LocalizationMcpError";
    this.code = code;
    this.details = options.details;
    this.retryable = options.retryable ?? false;
  }
}

export interface ToolErrorPayload {
  [key: string]: unknown;
  code: ErrorCode;
  message: string;
  retryable: boolean;
  details?: Record<string, unknown>;
  reference?: string;
}

/**
 * Converts any thrown value into a structured MCP tool error result.
 * Known errors keep their code and message. Unknown errors are logged to
 * stderr with a reference ID and reported to the agent without a stack trace.
 */
export function toToolErrorResult(error: unknown, logger: Logger, toolName: string): CallToolResult {
  let payload: ToolErrorPayload;
  if (error instanceof LocalizationMcpError) {
    payload = { code: error.code, message: error.message, retryable: error.retryable };
    if (error.details) payload.details = error.details;
    logger.warn("tool returned error", { tool: toolName, code: error.code });
  } else {
    const reference = randomUUID();
    logger.error("unexpected tool failure", { tool: toolName, reference, error });
    payload = {
      code: "INTERNAL_ERROR",
      message: `Internal error in ${toolName}. Details were logged to the server's stderr (reference ${reference}).`,
      retryable: false,
      reference,
    };
  }
  return {
    isError: true,
    content: [{ type: "text", text: `[${payload.code}] ${payload.message}` }],
    structuredContent: payload,
  };
}
