import type { ResponseContract, Transport, TransportRequest, TransportResult } from "../../src/api/client.js";
import type { RemoteKeyVerifier, RemoteKeyState } from "../../src/api/remote.js";

/**
 * SYNTHETIC API test doubles (PHASE 06). They describe NO real Beymen API behavior: the response schema below is
 * invented for tests and labelled SYNTHETIC_TEST_ONLY; nothing here establishes any API contract.
 */

export const SYNTHETIC_CONTRACT: ResponseContract = {
  provenance: "SYNTHETIC_TEST_ONLY",
  parse(_status, body) {
    try {
      const data = JSON.parse(Buffer.from(body).toString("utf8")) as { results?: unknown; receipt?: unknown };
      if (!Array.isArray(data.results)) return { ok: false };
      const records = data.results.map((r: { key?: unknown; tenantId?: unknown; storeId?: unknown; result?: unknown }) => {
        if (typeof r.key !== "string" || typeof r.tenantId !== "number" || typeof r.storeId !== "number" || !["CREATED", "ALREADY_EXISTS", "FAILED"].includes(r.result as string)) throw new Error("bad");
        return { key: r.key, tenantId: r.tenantId, storeId: r.storeId, result: r.result as "CREATED" | "ALREADY_EXISTS" | "FAILED" };
      });
      // SYNTHETIC per-request receipt (PHASE 10 attribution); the real API's equivalent is unknown (BLK-002/BLK-003).
      return { ok: true, records, receipt: typeof data.receipt === "string" ? data.receipt : null };
    } catch {
      return { ok: false };
    }
  },
};

/** Records every call; answers with a scripted result (or never answers, to exercise timeouts). */
export function scriptedTransport(answer: (req: TransportRequest) => TransportResult | "HANG"): { transport: Transport; calls: TransportRequest[] } {
  const calls: TransportRequest[] = [];
  const transport: Transport = (req) => {
    calls.push(req);
    const a = answer(req);
    if (a === "HANG") return new Promise<TransportResult>(() => undefined);
    return Promise.resolve(a);
  };
  return { transport, calls };
}

export const json = (v: unknown): Uint8Array => new Uint8Array(Buffer.from(JSON.stringify(v), "utf8"));

export function syntheticVerifier(state: (key: string, tenantId: number, storeId: number) => RemoteKeyState | "OMIT", provenance: RemoteKeyVerifier["provenance"] = "SYNTHETIC_TEST"): RemoteKeyVerifier {
  return {
    provenance,
    lookup: (keys, targets) =>
      Promise.resolve(
        keys.flatMap((key) =>
          targets.flatMap((t) => {
            const s = state(key, t.tenantId, t.storeId);
            return s === "OMIT" ? [] : [{ key, tenantId: t.tenantId, storeId: t.storeId, state: s }];
          }),
        ),
      ),
  };
}
