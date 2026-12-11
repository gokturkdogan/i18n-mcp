import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Logger } from "../logging/logger.js";
import { admitRequest, API_CSP, LOOPBACK_ADDRESS, pageCsp, securityHeaders } from "./request-guard.js";
import type { BrowserSession, BrowserSessions } from "./sessions.js";

/**
 * Local Browser Review listener: a temporary PRESENTATION transport for hosts that cannot render MCP Apps.
 *
 * - Built-in node:http only; bound to 127.0.0.1 on an OS-assigned port (never the wildcard address, never a LAN address).
 * - Started lazily for a prepared review, unref'd (it never keeps the MCP process alive) and stopped when no browser
 *   session or pending link needs it. The MCP stdio connection is unaffected.
 * - Serves exactly the review page and five narrow JSON endpoints (session exchange, review state, review update,
 *   Send Request, close). No static files, no generic tool endpoint, no proxying, no CORS, no redirects.
 * - Every request passes `admitRequest` (Host / Origin / method / path / content type) and, for the API, the session
 *   header. Bodies, header sizes, concurrency and request time are bounded.
 * - Only the Send Request route of an EXECUTE session, with the single-use capability for the exact displayed plan, can
 *   start an execution (the server-owned one-click service); every other route is review/edit/export only.
 */

/** The authenticated browser session a request belongs to (its token never leaves this process except to the page). */
export interface BrowserCaller {
  token: string;
  session: BrowserSession;
}

export interface BrowserReviewBackend {
  /** The review page with this response's CSP nonce. */
  page(nonce: string): string;
  /** Current review state for the caller's bound review session (CallToolResult-shaped JSON). */
  state(caller: BrowserCaller): Promise<Record<string, unknown>>;
  /** Applies a validated update to the caller's bound review session (CallToolResult-shaped JSON). */
  update(caller: BrowserCaller, body: unknown): Promise<Record<string, unknown>>;
  /** Send Request: consumes the caller's single-use execution capability and starts the one-click execution. */
  execute(caller: BrowserCaller, body: unknown): Promise<{ status: number; body: Record<string, unknown> }>;
  /** True while a server-owned execution is running (the listener is then never stopped). */
  busy(): boolean;
  /** True while this review's execution is running (its browser sessions are never superseded then). */
  reviewBusy(reviewSessionId: string): boolean;
}

export interface ReviewServerOptions {
  backend: BrowserReviewBackend;
  sessions: BrowserSessions;
  logger: Logger;
  maxBodyBytes?: number;
  maxInFlight?: number;
  sweepIntervalMs?: number;
  /** Called after the listener stopped because nothing needed it any more. */
  onIdleStop?: () => void;
}

export interface ReviewServer {
  readonly address: string;
  readonly port: number;
  reviewUrl(bootstrap: string): string;
  close(): Promise<void>;
}

const SESSION_HEADER = "x-lmcp-session";
export const LIMIT_MESSAGE = "Too many browser reviews are open. Press Close review in a review tab you no longer need (a tab closed without it frees its place after 20 idle minutes by default), then ask the agent to open this review again.";
const DEFAULT_MAX_BODY = 256 * 1024;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function readJson(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"] ?? "0");
    if (Number.isFinite(declared) && declared > maxBytes) {
      reject(new HttpError(413, "request body too large"));
      req.resume();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let failed = false;
    req.on("data", (chunk: Buffer) => {
      if (failed) return;
      size += chunk.length;
      if (size > maxBytes) {
        failed = true;
        reject(new HttpError(413, "request body too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (failed) return;
      try {
        resolve(size === 0 ? {} : (JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown));
      } catch {
        reject(new HttpError(400, "malformed JSON"));
      }
    });
    req.on("error", () => {
      if (!failed) reject(new HttpError(400, "request aborted"));
      failed = true;
    });
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { ...securityHeaders("application/json; charset=utf-8", API_CSP), "Content-Length": String(Buffer.byteLength(text)) });
  res.end(text);
}

function errorBody(message: string): Record<string, unknown> {
  return { isError: true, content: [{ type: "text", text: message }] };
}

export async function startReviewServer(options: ReviewServerOptions): Promise<ReviewServer> {
  const maxBody = options.maxBodyBytes ?? DEFAULT_MAX_BODY;
  const maxInFlight = options.maxInFlight ?? 8;
  const { sessions, backend, logger } = options;
  let inFlight = 0;
  let port = 0;
  let closed = false;

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const admission = admitRequest({
      method: req.method,
      url: req.url,
      host: req.headers.host,
      origin: typeof req.headers.origin === "string" ? req.headers.origin : undefined,
      secFetchSite: typeof req.headers["sec-fetch-site"] === "string" ? req.headers["sec-fetch-site"] : undefined,
      contentType: req.headers["content-type"],
      port,
    });
    if (!admission.ok) {
      req.resume();
      sendJson(res, admission.status, errorBody(admission.reason));
      return;
    }
    if (admission.route === "PAGE") {
      req.resume();
      const nonce = randomBytes(18).toString("base64url");
      const html = backend.page(nonce);
      res.writeHead(200, { ...securityHeaders("text/html; charset=utf-8", pageCsp(nonce)), "Content-Length": String(Buffer.byteLength(html)) });
      res.end(html);
      return;
    }
    if (admission.route === "SESSION") {
      const body = (await readJson(req, 4096)) as { bootstrap?: unknown };
      const r = sessions.exchange(body && typeof body === "object" ? body.bootstrap : undefined, (id) => backend.reviewBusy(id));
      if (!r.ok) {
        logger.info("browser review link refused", { reason: r.reason });
        sendJson(res, r.reason === "LIMIT" ? 429 : 401, errorBody(r.reason === "LIMIT" ? LIMIT_MESSAGE : "This review link has expired or was already used. Ask the agent to open the browser review again."));
        return;
      }
      if (r.superseded) logger.info("browser review session superseded by a new link of the same review", { session: r.superseded });
      logger.info("browser review connected", { session: r.session.handle, reviewSessionId: r.session.reviewSessionId });
      sendJson(res, 200, { sessionToken: r.token, expiresAt: new Date(r.session.expiresAt).toISOString() });
      return;
    }
    const header = req.headers[SESSION_HEADER];
    const token = typeof header === "string" ? header : undefined;
    const auth = sessions.authenticate(token);
    if (!auth.ok) {
      req.resume();
      sendJson(res, 401, errorBody("The browser review session ended or is not valid. Ask the agent to open the browser review again."));
      return;
    }
    const caller: BrowserCaller = { token: token as string, session: auth.session };
    if (admission.route === "STATE") {
      req.resume();
      sendJson(res, 200, await backend.state(caller));
      return;
    }
    if (admission.route === "UPDATE") {
      const body = await readJson(req, maxBody);
      sendJson(res, 200, await backend.update(caller, body));
      return;
    }
    if (admission.route === "EXECUTE") {
      const body = await readJson(req, 4096);
      const r = await backend.execute(caller, body);
      sendJson(res, r.status, r.body);
      return;
    }
    // CLOSE
    req.resume();
    sessions.revoke(token as string);
    logger.info("browser review closed", { session: auth.session.handle });
    sendJson(res, 200, { closed: true });
    setTimeout(stopIfIdle, 250).unref();
  }

  const server: Server = createServer((req, res) => {
    if (inFlight >= maxInFlight) {
      req.resume();
      sendJson(res, 429, errorBody("busy"));
      return;
    }
    inFlight += 1;
    handle(req, res)
      .catch((error: unknown) => {
        if (error instanceof HttpError) sendJson(res, error.status, errorBody(error.message));
        else {
          logger.error("browser review request failed", { error });
          if (!res.headersSent) sendJson(res, 500, errorBody("internal error"));
        }
      })
      .finally(() => {
        inFlight -= 1;
      });
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  server.maxHeadersCount = 64;

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ port: 0, host: LOOPBACK_ADDRESS, exclusive: true }, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string" || address.address !== LOOPBACK_ADDRESS) {
    server.close();
    throw new Error("the browser review listener is not bound to the IPv4 loopback address");
  }
  port = address.port;
  server.unref();

  function close(): Promise<void> {
    if (closed) return Promise.resolve();
    closed = true;
    clearInterval(sweeper);
    return new Promise((resolve) => {
      server.close(() => resolve());
      server.closeIdleConnections();
    });
  }
  function stopIfIdle(): void {
    if (!closed && inFlight === 0 && sessions.idle() && !backend.busy()) {
      logger.info("browser review listener stopped (no active review)", { port });
      void close().then(() => options.onIdleStop?.());
    }
  }
  const sweeper = setInterval(stopIfIdle, options.sweepIntervalMs ?? 15_000);
  sweeper.unref();
  logger.info("browser review listener started", { address: LOOPBACK_ADDRESS, port });

  return {
    address: LOOPBACK_ADDRESS,
    port,
    reviewUrl: (bootstrap: string) => `http://${LOOPBACK_ADDRESS}:${port}/review#b=${bootstrap}`,
    close,
  };
}
