import { readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { expect } from "vitest";
import type { BrowserLauncher } from "../../src/browser/launch.js";
import { createGitRunner } from "../../src/git/git-runner.js";
import { activatedHarness, startTestApiServer, type DialogAnswer, type TestApiServer } from "./bulkupsert-server.js";
import type { HarnessOptions } from "./harness.js";
import * as C from "./replace-cases.js";
import { call, pipeline, replaceRepo, REPLACE_BASELINE } from "./replace-fixture.js";
import { isolatedGitHome, type FixtureRepo } from "./temp-repo.js";

/**
 * One-click execution fixture: the real server in process, an isolated loopback bulkupsert test API (owner-contract
 * shape), an activated owner configuration in a temporary config directory, and the REAL Local Browser Review listener.
 * The test launcher plays the operating system: it receives the send-capable link (never shown in tool output) and
 * exchanges it like a browser would. All requests go to loopback only (network guard).
 */

export const PD = "app/components/product/ProductDetail.vue";
export const CARD = "app/components/promo/PromoCard.vue";
export const KEYS: Record<string, [string, string]> = { "Ücretsiz Kargo": ["productDetail.delivery.freeShipping", "Free Shipping"], Keşfet: ["productDetail.actions.discover", "Discover"], "Ürün Ara": ["productDetail.search.placeholder", "Search Products"] };
export const PD_CHANGED = (REPLACE_BASELINE[PD] as string).replace("    <p>Ürün Açıklaması</p>\n", '    <p>Ürün Açıklaması</p>\n    <p>Ücretsiz Kargo</p>\n    <button>Keşfet</button>\n    <input placeholder="Ürün Ara" />\n');
export const read = (repo: FixtureRepo, rel: string): string => readFileSync(join(repo.root, rel), "utf8");

export interface Raw {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  json: () => Record<string, unknown>;
}

export function raw(port: number, o: { method?: string; path: string; headers?: Record<string, string>; body?: string }): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method: o.method ?? "GET", path: o.path, headers: { host: `127.0.0.1:${port}`, ...o.headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body, json: () => JSON.parse(body) as Record<string, unknown> });
      });
    });
    req.on("error", reject);
    req.setTimeout(30_000, () => req.destroy(new Error(`no answer from the review listener: ${o.method ?? "GET"} ${o.path}`)));
    if (o.body !== undefined) req.write(o.body);
    req.end();
  });
}

export interface ExecutionView {
  status: string;
  running: boolean;
  operationId: string | null;
  api: { outcome: string; httpStatus: number | null; confirmed: number; expected: number; summary: string } | null;
  source: { status: string; localized: number; files: number; summary: string } | null;
  message: string;
}

export interface BrowserState {
  isError?: boolean;
  content: Array<{ text: string }>;
  structuredContent: {
    reviewSessionId: string;
    serverRevision: number;
    appliedRequestRevision: number;
    plan: { planId: string; fingerprint: string; json: string; sha256: string } | null;
    replacement: { replacementPlanId: string; fingerprint: string; eligibility: string; blocked: Array<{ candidateId: string; reason: string }> } | null;
    entries: Array<{ candidateId: string; tr: string; key: string; en: string; status: string }>;
    selection: { brandIds: string[]; tags: string[]; workflowMode: string; endpoint: string };
    directSubmission: { enabled: boolean; reasons: string[] };
    execution: ExecutionView | null;
  };
  browser: { scope: string; capability: string | null; rawResponse: { status: string; bytes: number | null; text: string | null } | null; checks: string[] };
}

/** A browser session against the real listener: page-equivalent calls with exact Host/Origin/headers. */
export function browserClient(port: number, token: string) {
  const origin = `http://127.0.0.1:${port}`;
  let revision = 0;
  const post = (path: string, body: unknown, t: string | null = token) => raw(port, { method: "POST", path, body: JSON.stringify(body), headers: { origin, "content-type": "application/json", ...(t ? { "x-lmcp-session": t } : {}) } });
  const state = async (): Promise<BrowserState> => {
    const r = await raw(port, { path: "/api/review", headers: { "x-lmcp-session": token, "sec-fetch-site": "same-origin" } });
    expect(r.status, r.body).toBe(200);
    const s = r.json() as unknown as BrowserState;
    revision = Math.max(revision, s.structuredContent.appliedRequestRevision);
    return s;
  };
  const update = async (args: Record<string, unknown>): Promise<BrowserState> => {
    const r = await post("/api/review/update", { requestRevision: ++revision, ...args });
    expect(r.status, r.body).toBe(200);
    return r.json() as unknown as BrowserState;
  };
  const execute = (capability: string | null) => post("/api/review/execute", capability === null ? {} : { capability });
  const waitDone = async (timeoutMs = 90_000): Promise<BrowserState> => {
    const t0 = Date.now();
    for (;;) {
      const s = await state();
      const ex = s.structuredContent.execution;
      if (ex && !ex.running) return s;
      if (Date.now() - t0 > timeoutMs) throw new Error(`execution still ${ex?.status ?? "not started"} after ${timeoutMs} ms`);
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  return { port, origin, token, post, state, update, execute, waitDone };
}
export type BrowserClient = ReturnType<typeof browserClient>;

/** Plays the OS browser launcher: exchanges the launched (send-capable) link and remembers the session. */
export function testLauncher(): { launcher: BrowserLauncher; launches: string[]; sessions: Array<{ port: number; token: string }> } {
  const launches: string[] = [];
  const sessions: Array<{ port: number; token: string }> = [];
  const launcher: BrowserLauncher = async (url) => {
    launches.push(url);
    const u = new URL(url);
    const port = Number(u.port);
    const r = await raw(port, { method: "POST", path: "/api/session", body: JSON.stringify({ bootstrap: u.hash.slice(3) }), headers: { origin: `http://127.0.0.1:${port}`, "content-type": "application/json" } });
    if (r.status === 200) sessions.push({ port, token: r.json().sessionToken as string });
    return { status: "STARTED", detail: "test launcher" };
  };
  return { launcher, launches, sessions };
}

const git = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() } });

export interface OneClickOptions {
  withCard?: boolean;
  activation?: Record<string, unknown>;
  /** Additional test configuration (e.g. a longer test-API response window); merged over the activated defaults. */
  config?: Record<string, unknown>;
  answers?: DialogAnswer[];
  extra?: Partial<HarnessOptions>;
  /** Extra repository edits before the scan (e.g. unsupported contexts). */
  prepare?: (repo: FixtureRepo) => void;
  propose?: (tr: string, component: string, index: number) => [string, string];
  brandIds?: string[];
  tags?: string[];
  /** Endpoint override (default: the isolated loopback test API). */
  endpoint?: (api: TestApiServer) => string;
}

/** Prepared review in an execution-capable browser session, stores and tags selected, ready for Send Request. */
export async function oneClickFixture(cleanups: Array<() => Promise<void> | void>, o: OneClickOptions = {}) {
  const api = await startTestApiServer();
  cleanups.push(api.close);
  const t = testLauncher();
  const { h, dialogs, stateRoot } = await activatedHarness(api, { ...(o.answers ? { answers: o.answers } : {}), ...(o.activation ? { activation: o.activation } : {}), ...(o.config ? { config: o.config } : {}), extra: { git, browserLauncher: t.launcher, ...o.extra } });
  cleanups.push(h.close);
  const repo = replaceRepo();
  cleanups.push(repo.cleanup);
  repo.write(PD, PD_CHANGED);
  if (o.withCard) repo.write(CARD, C.PROMO_CARD);
  o.prepare?.(repo);
  const p = await pipeline(h, repo, o.propose ?? ((tr, comp, i) => (comp === "ProductDetail" ? (KEYS[tr] as [string, string]) : C.keyFor(tr, comp, i))));
  const open = await call<{ reviewSessionId: string; browserConnected: boolean; sendFromBrowser: boolean; url: string | null; listener: { port: number } }>(h, "localization_open_browser_review", { draftId: p.draftId, draftRevision: p.revision });
  expect(open.isError, open.text).toBe(false);
  const session = t.sessions[0];
  if (!session) throw new Error("the launched browser session was not established");
  const browser = browserClient(session.port, session.token);
  await browser.state();
  const selected = await browser.update({ brandIds: o.brandIds ?? ["beymen", "network"], tags: o.tags ?? ["atlas", "cop_locales"], workflowMode: "DIRECT_API_SUBMISSION", endpoint: o.endpoint ? o.endpoint(api) : api.url });
  return { api, h, dialogs, stateRoot, repo, p, open, browser, selected, launcher: t };
}
