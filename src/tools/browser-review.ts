import { z } from "zod";
import { createBrowserSessions, type BrowserSessions } from "../browser/sessions.js";
import { startReviewServer, type BrowserReviewBackend, type ReviewServer } from "../browser/review-server.js";
import type { LaunchResult } from "../browser/launch.js";
import { LocalizationMcpError, toToolErrorResult } from "../errors.js";
import { buildBrowserReviewHtml, BROWSER_REVIEW_NOTICE } from "../ui/review-html.js";
import { guarded, requireValidConfig, textAndStructured, type ToolContext } from "./context.js";
import { applyReviewUpdate, openReviewSession, reviewState, UpdateReviewInput, type ReviewState } from "./review.js";

/**
 * Local Browser Review adapter: the same server-owned review (open/update/state services of review.ts), presented in
 * the developer's default browser for hosts that cannot render MCP Apps. Review / edit / export only — the browser
 * state always reports sending, pasted responses and source replacement as unavailable, and the listener has no route
 * that could reach them.
 */

export const OPEN_BROWSER_REVIEW_TOOL = "localization_open_browser_review";

const Id = z.string().min(1).max(64);
const BrowserUpdateInput = UpdateReviewInput.omit({ reviewSessionId: true });
const CONNECT_WAIT_MS = 4_000;
const SEND_UNAVAILABLE = "Sending from the browser review is not available yet. Copy the JSON instead.";
const REPLACE_UNAVAILABLE = "Source replacement is not available in the browser review.";
const MANUAL_UNAVAILABLE = "Recording an API response is not available in the browser review.";

export interface BrowserReviewRuntime {
  sessions: BrowserSessions | null;
  server: ReviewServer | null;
  starting: Promise<ReviewServer> | null;
}

export function createBrowserReviewRuntime(): BrowserReviewRuntime {
  return { sessions: null, server: null, starting: null };
}

/** Browser presentation of the server-owned state: execution is never offered here. */
export function forBrowser(st: ReviewState): ReviewState {
  return {
    ...st,
    notice: BROWSER_REVIEW_NOTICE,
    directSubmission: { enabled: false, reasons: [SEND_UNAVAILABLE] },
    sourceReplacement: { enabled: false, reason: REPLACE_UNAVAILABLE },
    manualResponse: { enabled: false, reason: MANUAL_UNAVAILABLE },
  };
}

function toolLike(st: ReviewState, head: string): Record<string, unknown> {
  return { content: [{ type: "text", text: head }], structuredContent: forBrowser(st) };
}

function backendFor(ctx: ToolContext): BrowserReviewBackend {
  return {
    page: (nonce) => buildBrowserReviewHtml(nonce),
    state: (reviewSessionId) => {
      try {
        return Promise.resolve(toolLike(reviewState(ctx, reviewSessionId), "Review state."));
      } catch (error) {
        return Promise.resolve(toToolErrorResult(error, ctx.logger, "browser-review/state"));
      }
    },
    update: async (reviewSessionId, body) => {
      try {
        const parsed = BrowserUpdateInput.safeParse(body);
        if (!parsed.success) throw new LocalizationMcpError("INVALID_INPUT", "The browser review sent an invalid update; nothing was changed.");
        const res = await applyReviewUpdate(ctx, { ...parsed.data, reviewSessionId });
        const st = res.structuredContent as ReviewState | undefined;
        if (res.isError || !st) return res;
        const first = res.content[0];
        return toolLike(st, first && first.type === "text" ? first.text : "Review updated.");
      } catch (error) {
        return toToolErrorResult(error, ctx.logger, "browser-review/update");
      }
    },
  };
}

async function ensureServer(ctx: ToolContext): Promise<{ server: ReviewServer; sessions: BrowserSessions }> {
  const rt = ctx.browserReview;
  const config = requireValidConfig(ctx);
  rt.sessions ??= createBrowserSessions(config.review.browser);
  const sessions = rt.sessions;
  if (rt.server) return { server: rt.server, sessions };
  rt.starting ??= startReviewServer({
    backend: backendFor(ctx),
    sessions,
    logger: ctx.logger,
    onIdleStop: () => {
      rt.server = null;
    },
  }).finally(() => {
    rt.starting = null;
  });
  try {
    rt.server = await rt.starting;
  } catch (error) {
    ctx.logger.warn("browser review listener could not start", { error });
    throw new LocalizationMcpError("BROWSER_REVIEW_UNAVAILABLE", "The local browser review could not be started on 127.0.0.1. Use localization_prepare_payload_plan and localization_get_payload_plan (section export) for the exact JSON instead.");
  }
  return { server: rt.server, sessions };
}

const Out = z.object({
  presentation: z.literal("BROWSER"),
  reviewSessionId: z.string(),
  entries: z.int(),
  accessScope: z.literal("REVIEW_EDIT_EXPORT_ONLY"),
  execution: z.literal("NOT_AVAILABLE_IN_BROWSER_REVIEW"),
  listener: z.object({ address: z.literal("127.0.0.1"), port: z.int() }),
  launch: z.object({ requested: z.boolean(), status: z.enum(["STARTED", "FAILED", "REFUSED", "NOT_REQUESTED"]), detail: z.string() }),
  browserConnected: z.boolean().describe("True only when the browser exchanged this link with the server; it does not prove that a human is looking at it."),
  url: z.string().nullable().describe("Review-only URL (single use, short-lived) when the browser did not connect; null when it connected."),
  linkExpiresAt: z.string().nullable(),
});

export function registerBrowserReviewTool(ctx: ToolContext): void {
  ctx.server.registerTool(
    OPEN_BROWSER_REVIEW_TOOL,
    {
      title: "Open localization review in the browser",
      description:
        "For hosts that cannot render MCP Apps (or when the native review did not appear): opens the same server-owned compact review in the developer's default browser via a temporary listener on 127.0.0.1. Pass draftId + draftRevision of the LOCALLY_VALIDATED draft for a new review, or reviewSessionId to reopen an existing review. The browser review can edit keys/English, select stores and tags and copy the exact JSON; it cannot send requests, record responses or replace source text. Returns a single-use review link only when the browser did not connect.",
      inputSchema: z.strictObject({
        draftId: Id.optional(),
        draftRevision: z.int().min(1).max(1_000_000).optional(),
        reviewSessionId: Id.optional(),
        openBrowser: z.boolean().default(true).describe("Ask the operating system to open the default browser (false: only return the review link)."),
      }),
      outputSchema: Out,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args) =>
      guarded(ctx, OPEN_BROWSER_REVIEW_TOOL, async () => {
        const config = requireValidConfig(ctx);
        const byDraft = args.draftId !== undefined || args.draftRevision !== undefined;
        if (byDraft === (args.reviewSessionId !== undefined) || (byDraft && (args.draftId === undefined || args.draftRevision === undefined))) {
          throw new LocalizationMcpError("INVALID_INPUT", "Pass either draftId + draftRevision (new review) or reviewSessionId (reopen), not both.");
        }
        const st = byDraft ? (await openReviewSession(ctx, config, { draftId: args.draftId as string, draftRevision: args.draftRevision as number })).state : reviewState(ctx, args.reviewSessionId as string);
        if (st.stale) throw new LocalizationMcpError("REVIEW_STALE", "The review is stale; prepare a new draft from fresh evidence.");
        if (st.entries.length === 0) throw new LocalizationMcpError("NO_ELIGIBLE_OCCURRENCES", "The review has no localization entries; no browser review was started.");
        const { server, sessions } = await ensureServer(ctx);
        const issued = sessions.issueBootstrap(st.reviewSessionId, Date.parse(st.expiresAt));
        const url = server.reviewUrl(issued.bootstrap);
        let launch: LaunchResult | { status: "NOT_REQUESTED"; detail: string } = { status: "NOT_REQUESTED", detail: "openBrowser was false" };
        let connected = false;
        if (args.openBrowser) {
          const waiting = sessions.waitForExchange(issued.digest, CONNECT_WAIT_MS);
          launch = await ctx.browserLauncher(url, server.port);
          connected = launch.status === "STARTED" ? await waiting : false;
        }
        const link = connected ? null : url;
        const structured: z.infer<typeof Out> = {
          presentation: "BROWSER",
          reviewSessionId: st.reviewSessionId,
          entries: st.entries.length,
          accessScope: "REVIEW_EDIT_EXPORT_ONLY",
          execution: "NOT_AVAILABLE_IN_BROWSER_REVIEW",
          listener: { address: "127.0.0.1", port: server.port },
          launch: { requested: args.openBrowser, status: launch.status, detail: launch.detail },
          browserConnected: connected,
          url: link,
          linkExpiresAt: link ? new Date(issued.expiresAt).toISOString() : null,
        };
        const text = connected
          ? `Browser review opened and connected (${st.entries.length} keys). It can edit, select stores/tags and copy the exact JSON; sending is not available there.`
          : [
              `Browser review ready (${st.entries.length} keys) but the browser has not connected${launch.status === "STARTED" ? " yet" : ""} (launch: ${launch.status}). Ask the developer to open this single-use URL, valid until ${structured.linkExpiresAt}:`,
              link as string,
            ].join("\n");
        return textAndStructured(text, structured);
      }),
  );
}
