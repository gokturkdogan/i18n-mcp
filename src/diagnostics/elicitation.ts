import type { ClientCapabilities, ServerContext } from "@modelcontextprotocol/server";

/** Minimal shape of the SDK's elicitInput (host dialog) so the confirmation flows and tests share one implementation. */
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
  options: { timeout: number; signal?: AbortSignal },
) => Promise<{ action: string; content?: Record<string, unknown> | undefined }>;

/** Whether the client advertised form elicitation (per spec an empty elicitation object means form support). */
export function elicitationFormSupported(caps: ClientCapabilities | undefined): boolean {
  const e = caps?.elicitation as Record<string, unknown> | undefined;
  if (!e) return false;
  return Object.keys(e).length === 0 || e.form !== undefined;
}

/** The host dialog of the current tool call. */
export function elicitFromContext(handlerCtx: ServerContext): ElicitFn {
  return (params, options) => handlerCtx.mcpReq.elicitInput(params, options);
}
