import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { join } from "node:path";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { createNodeHttpTransport } from "../../src/api/http-transport.js";
import type { Client } from "@modelcontextprotocol/client";
import { connectHarness, type HarnessOptions } from "./harness.js";
import { makeTempDir } from "./temp-repo.js";

/**
 * ISOLATED LOOPBACK test API server. It speaks the OWNER-SUPPLIED bulkupsert success contract
 * ({ data: { upsertedDataList: [...] }, isSuccess: true }) and records every request it receives, so tests can prove the
 * exact POST (method, headers, body), that exactly one request was made, and that no lookup or read-back request exists.
 * Two-language responses are SYNTHETIC: the owner example returned one language; the real two-language shape is
 * unverified. Nothing here contacts a real host (the global network guard allows only loopback).
 */

export interface ReceivedRequest {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** `release`: the answer is held until the test settles this promise (explicit synchronization instead of a fixed delay). */
export type Reply = { status: number; body: string; headers?: Record<string, string>; delayMs?: number; release?: Promise<unknown>; before?: () => void } | "HANG" | "DESTROY";

export interface TestApiServer {
  url: string;
  requests: ReceivedRequest[];
  /** Replace the reply strategy (default: complete success for whatever was posted). */
  reply: (fn: (req: ReceivedRequest) => Reply) => void;
  /** Resolves as soon as `count` requests have been received in full (event-driven); rejects after `timeoutMs`. */
  received: (count: number, timeoutMs: number) => Promise<void>;
  close: () => Promise<void>;
}

interface PostedRecord {
  key: string;
  storeId: number;
  tenantId: number;
  lastModifiedId: number;
  tag: string[];
  values: Array<{ value: string; languageCode: string }>;
}

/** Owner-shaped success response for a posted body. Options model the variations the tests need (labelled synthetic). */
export function upsertResponse(body: string, opt: { languages?: Array<"tr" | "en">; drop?: (r: PostedRecord) => boolean; mutate?: (r: PostedRecord) => PostedRecord; extra?: PostedRecord[]; reverse?: boolean; isSuccess?: unknown } = {}): string {
  const posted = JSON.parse(body) as PostedRecord[];
  let list = posted.filter((r) => !opt.drop?.(r)).map((r) => opt.mutate?.(r) ?? r);
  if (opt.extra) list = [...list, ...opt.extra];
  if (opt.reverse) list = [...list].reverse();
  const languages = opt.languages ?? ["tr", "en"];
  return JSON.stringify({
    data: {
      upsertedDataList: list.map((r, i) => ({
        key: r.key,
        storeId: r.storeId,
        tenantId: r.tenantId,
        createTime: "0001-01-01T00:00:00",
        lastModifiedId: r.lastModifiedId,
        tags: [...r.tag].reverse(),
        values: r.values.filter((v) => languages.includes(v.languageCode as "tr" | "en")).map((v, j) => ({ value: v.value, languageCode: v.languageCode, id: `6b1932f5${String(i).padStart(8, "0")}${j}` })),
        id: `6b1932f59d13aa57${String(i).padStart(8, "0")}`,
      })),
    },
    isSuccess: opt.isSuccess ?? true,
  });
}

export async function startTestApiServer(): Promise<TestApiServer> {
  const requests: ReceivedRequest[] = [];
  const waiters: Array<{ count: number; resolve: () => void }> = [];
  let strategy: (req: ReceivedRequest) => Reply = (req) => ({ status: 200, body: upsertResponse(req.body), headers: { "content-type": "application/json" } });
  const server: Server = createServer((req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const received: ReceivedRequest = { method: req.method ?? "", path: req.url ?? "", headers: { ...req.headers }, body: Buffer.concat(chunks).toString("utf8") };
      requests.push(received);
      for (const w of waiters.splice(0)) {
        if (requests.length >= w.count) w.resolve();
        else waiters.push(w);
      }
      const r = strategy(received);
      if (r === "HANG") return;
      if (r === "DESTROY") {
        req.socket.destroy();
        return;
      }
      const answer = () => {
        r.before?.();
        res.writeHead(r.status, r.headers ?? { "content-type": "application/json" });
        res.end(r.body);
      };
      if (r.release) void r.release.then(answer, answer);
      else if (r.delayMs) setTimeout(answer, r.delayMs);
      else answer();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}/localization-api/api/Localization/bulkupsert`,
    requests,
    reply: (fn) => {
      strategy = fn;
    },
    received: (count, timeoutMs) =>
      new Promise<void>((resolve, reject) => {
        if (requests.length >= count) return resolve();
        const timer = setTimeout(() => {
          const i = waiters.indexOf(w);
          if (i >= 0) waiters.splice(i, 1);
          reject(new Error(`the test API received ${requests.length} of ${count} expected request(s) within ${timeoutMs} ms`));
        }, timeoutMs);
        const w = {
          count,
          resolve: () => {
            clearTimeout(timer);
            resolve();
          },
        };
        waiters.push(w);
      }),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export type DialogAnswer = "accept" | "decline" | "cancel" | "untick";

/**
 * A test host with form elicitation and an activated owner configuration: XDG config dir with an owner-only
 * destinations file allowlisting the loopback test URL (allowInsecureHttp, like the internal HTTP endpoint), owner
 * policy `activation` (default: state directory ENABLED, in-place writer) and the real Node transport with the
 * TEST-ONLY loopback permission. `answers` scripts the developer's answers in the host dialogs (last answer repeats).
 */
export async function activatedHarness(api: TestApiServer, options: { answers?: DialogAnswer[]; activation?: Record<string, unknown>; config?: Record<string, unknown>; extra?: Partial<HarnessOptions>; clientCapabilities?: HarnessOptions["clientCapabilities"]; clientName?: string } = {}) {
  const home = makeTempDir("lmcp-act-home-");
  const configHome = join(home, ".config");
  const dir = join(configHome, "localization-mcp");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const dest = join(dir, "authorized-destinations.json");
  writeFileSync(dest, JSON.stringify({ version: 1, destinations: [{ url: api.url, allowInsecureHttp: true, note: "isolated loopback test server" }] }), { mode: 0o600 });
  chmodSync(dest, 0o600);
  const dialogs: Array<{ message: string; required: string[] }> = [];
  const answers = options.answers ?? ["accept"];
  const h = await connectHarness({
    config: { activation: { stateDirectory: "ENABLED", sourceWriter: "IN_PLACE", ...options.activation }, api: { timeoutMs: 2_000 }, ...options.config },
    env: { XDG_CONFIG_HOME: configHome },
    homedir: home,
    clientCapabilities: options.clientCapabilities ?? { elicitation: { form: {} }, extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [RESOURCE_MIME_TYPE] } } },
    ...(options.clientName ? { clientName: options.clientName } : {}),
    transport: createNodeHttpTransport({ allowLoopback: true }),
    setup: (client: Client) =>
      client.setRequestHandler("elicitation/create", (req) => {
        const p = req.params as { message: string; requestedSchema: { required: string[] } };
        dialogs.push({ message: p.message, required: p.requestedSchema.required });
        const a = answers[Math.min(dialogs.length - 1, answers.length - 1)] as DialogAnswer;
        const content = Object.fromEntries(p.requestedSchema.required.map((k, i) => [k, a === "untick" ? i !== 0 : true]));
        return Promise.resolve(a === "accept" || a === "untick" ? { action: "accept", content } : { action: a }) as never;
      }),
    ...options.extra,
  });
  return { h, dialogs, home, stateRoot: join(dir, "state") };
}
