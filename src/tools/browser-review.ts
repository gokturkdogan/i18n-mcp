import { z } from "zod";
import { createBrowserSessions, type AccessScope, type BrowserSessions } from "../browser/sessions.js";
import { startReviewServer, type BrowserCaller, type BrowserReviewBackend, type ReviewServer } from "../browser/review-server.js";
import type { LaunchResult } from "../browser/launch.js";
import { LocalizationMcpError, toToolErrorResult } from "../errors.js";
import { buildBrowserReviewHtml, BROWSER_REVIEW_NOTICE } from "../ui/review-html.js";
import { guarded, requireValidConfig, textAndStructured, type ToolContext } from "./context.js";
import { applyReviewUpdate, openReviewSession, reviewState, UpdateReviewInput, type ReviewState } from "./review.js";
import { startOneClick } from "./one-click.js";
import { executionBinding, isRunning } from "./one-click-state.js";

/**
 * Local Browser Review adapter: the same server-owned review (open/update/state services of review.ts), presented in
 * the developer's default browser. VIEW-ONLY sessions (links that may appear in tool output) can edit and copy; the
 * session created from the link handed only to the OS browser launcher can also use Send Request, which starts the
 * server-owned one-click execution (./one-click.ts) after consuming a single-use capability for the exact plan shown.
 */

export const OPEN_BROWSER_REVIEW_TOOL = "localization_open_browser_review";

const Id = z.string().min(1).max(64);
const BrowserUpdateInput = UpdateReviewInput.omit({ reviewSessionId: true });
const CONNECT_WAIT_MS = 4_000;
const VIEW_ONLY = "This review link can view, edit and copy only. To send, ask the agent to open the review again (it opens in your browser).";
const CAPABILITY_TTL_MS = 10 * 60 * 1000;

export interface BrowserReviewRuntime {
  sessions: BrowserSessions | null;
  server: ReviewServer | null;
  starting: Promise<ReviewServer> | null;
}

export function createBrowserReviewRuntime(): BrowserReviewRuntime {
  return { sessions: null, server: null, starting: null };
}

/** Browser presentation of the server-owned state for one browser session's access scope. */
export function forBrowser(st: ReviewState, scope: AccessScope): ReviewState {
  return {
    ...st,
    notice: BROWSER_REVIEW_NOTICE,
    directSubmission: scope === "EXECUTE" ? st.directSubmission : { enabled: false, reasons: [VIEW_ONLY] },
    manualResponse: { enabled: false, reason: "Recording a pasted API response is not available in the browser review." },
  };
}

function backendFor(ctx: ToolContext, sessions: BrowserSessions): BrowserReviewBackend {
  /** State + (EXECUTE sessions only) the single-use capability for exactly this plan, raw response and record checks. */
  const present = (caller: BrowserCaller, st: ReviewState, head: string): Record<string, unknown> => {
    const binding = executionBinding(st);
    const capability = caller.session.scope === "EXECUTE" && st.directSubmission.enabled && binding ? sessions.issueCapability(caller.token, binding, CAPABILITY_TTL_MS) : null;
    const run = ctx.oneClickRuns.get(st.reviewSessionId);
    return {
      content: [{ type: "text", text: head }],
      structuredContent: forBrowser(st, caller.session.scope),
      browser: { scope: caller.session.scope, capability: capability?.capability ?? null, rawResponse: run?.raw ?? null, checks: run?.checks ?? [] },
    };
  };
  return {
    page: (nonce) => buildBrowserReviewHtml(nonce),
    state: (caller) => {
      try {
        return Promise.resolve(present(caller, reviewState(ctx, caller.session.reviewSessionId), "Review state."));
      } catch (error) {
        return Promise.resolve(toToolErrorResult(error, ctx.logger, "browser-review/state"));
      }
    },
    update: async (caller, body) => {
      try {
        const parsed = BrowserUpdateInput.safeParse(body);
        if (!parsed.success) throw new LocalizationMcpError("INVALID_INPUT", "The browser review sent an invalid update; nothing was changed.");
        const res = await applyReviewUpdate(ctx, { ...parsed.data, reviewSessionId: caller.session.reviewSessionId });
        const st = res.structuredContent as ReviewState | undefined;
        if (res.isError || !st) return res;
        const first = res.content[0];
        return present(caller, st, first && first.type === "text" ? first.text : "Review updated.");
      } catch (error) {
        return toToolErrorResult(error, ctx.logger, "browser-review/update");
      }
    },
    execute: (caller, body) => {
      const refuse = (status: number, text: string) => Promise.resolve({ status, body: { isError: true, content: [{ type: "text", text }] } });
      if (caller.session.scope !== "EXECUTE") return refuse(403, VIEW_ONLY);
      let st: ReviewState;
      try {
        st = reviewState(ctx, caller.session.reviewSessionId);
      } catch (error) {
        return refuse(409, error instanceof Error ? error.message : String(error));
      }
      const binding = executionBinding(st);
      const capability = body && typeof body === "object" ? (body as { capability?: unknown }).capability : undefined;
      const consumed = binding ? sessions.consumeCapability(caller.token, capability, binding) : { ok: false as const, reason: "STALE_PLAN" as const };
      if (!consumed.ok) {
        ctx.logger.info("browser Send Request refused", { session: caller.session.handle, reason: consumed.reason });
        return refuse(409, consumed.reason === "STALE_PLAN" ? "The review changed after it was shown; nothing was sent. Check the current JSON and click Send Request again." : "This Send Request was already used or has expired; nothing was sent. Reload the review.");
      }
      const started = startOneClick(ctx, caller.session.reviewSessionId, binding as string);
      if (!started.ok) return refuse(409, `Not sent: ${started.reason}`);
      ctx.logger.info("one-click Send Request accepted", { session: caller.session.handle, reviewSessionId: caller.session.reviewSessionId });
      return Promise.resolve({ status: 202, body: { accepted: true } });
    },
    busy: () => [...ctx.oneClickRuns.values()].some((r) => isRunning(r.view)),
  };
}

async function ensureServer(ctx: ToolContext): Promise<{ server: ReviewServer; sessions: BrowserSessions }> {
  const rt = ctx.browserReview;
  const config = requireValidConfig(ctx);
  rt.sessions ??= createBrowserSessions(config.review.browser);
  const sessions = rt.sessions;
  if (rt.server) return { server: rt.server, sessions };
  rt.starting ??= startReviewServer({
    backend: backendFor(ctx, sessions),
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
  sendFromBrowser: z.boolean().describe("True when the browser that the server launched can use Send Request (its link never appears in tool output)."),
  listener: z.object({ address: z.literal("127.0.0.1"), port: z.int() }),
  launch: z.object({ requested: z.boolean(), status: z.enum(["STARTED", "FAILED", "REFUSED", "NOT_REQUESTED"]), detail: z.string() }),
  browserConnected: z.boolean().describe("True only when the launched browser exchanged its link with the server; it does not prove that a human is looking at it."),
  url: z.string().nullable().describe("VIEW-ONLY review URL: single use, short-lived; edit and copy, never send. Returned when the launched browser did not connect; null when it connected."),
  linkExpiresAt: z.string().nullable(),
});

export function registerBrowserReviewTool(ctx: ToolContext): void {
  ctx.server.registerTool(
    OPEN_BROWSER_REVIEW_TOOL,
    {
      title: "Open localization review in the browser",
      description:
        "Opens the server-owned compact review in the developer's default browser (temporary listener on 127.0.0.1): for hosts without MCP Apps, when the native review did not appear, and for sending. Pass draftId + draftRevision of the LOCALLY_VALIDATED draft for a new review, or reviewSessionId to reopen an existing review (also used by the native review's Send Request). In the browser that the server opens, the developer edits, selects stores/tags, copies the JSON and clicks Send Request once: the server sends the exact JSON and localizes the source texts automatically after a complete verified response. This tool itself sends nothing and writes nothing; if the browser does not connect it returns a VIEW-ONLY link.",
      inputSchema: z.strictObject({
        draftId: Id.optional(),
        draftRevision: z.int().min(1).max(1_000_000).optional(),
        reviewSessionId: Id.optional(),
        openBrowser: z.boolean().default(true).describe("Ask the operating system to open the default browser (false: only return the review link)."),
      }),
      outputSchema: Out,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      _meta: { ui: { visibility: ["model", "app"] } },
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
        const expiry = Date.parse(st.expiresAt);
        let launch: LaunchResult | { status: "NOT_REQUESTED"; detail: string } = { status: "NOT_REQUESTED", detail: "openBrowser was false" };
        let connected = false;
        if (args.openBrowser) {
          // The send-capable link goes ONLY to the operating system's browser launcher, never into tool output or logs.
          const exec = sessions.issueBootstrap(st.reviewSessionId, expiry, "EXECUTE");
          const waiting = sessions.waitForExchange(exec.digest, CONNECT_WAIT_MS);
          launch = await ctx.browserLauncher(server.reviewUrl(exec.bootstrap), server.port);
          connected = launch.status === "STARTED" ? await waiting : false;
        }
        // Fallback for the agent to show: a separate VIEW-ONLY URL; edit and copy, it can never send.
        const view = connected ? null : sessions.issueBootstrap(st.reviewSessionId, expiry, "REVIEW");
        const link = view ? server.reviewUrl(view.bootstrap) : null;
        const structured: z.infer<typeof Out> = {
          presentation: "BROWSER",
          reviewSessionId: st.reviewSessionId,
          entries: st.entries.length,
          sendFromBrowser: connected,
          listener: { address: "127.0.0.1", port: server.port },
          launch: { requested: args.openBrowser, status: launch.status, detail: launch.detail },
          browserConnected: connected,
          url: link,
          linkExpiresAt: view ? new Date(view.expiresAt).toISOString() : null,
        };
        const text = connected
          ? `Localization review opened in the browser (${st.entries.length} keys). The developer selects stores and tags there and clicks Send Request once.`
          : [
              `The browser did not connect (launch: ${launch.status}). View-only link for the developer (single use, valid until ${structured.linkExpiresAt}; editing and copying only — sending needs the browser that the server opens):`,
              link as string,
            ].join("\n");
        return textAndStructured(text, structured);
      }),
  );
}
