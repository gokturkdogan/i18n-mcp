import type { Transport, TransportRequest, TransportResult } from "../../src/api/client.js";
import type { RemoteKeyVerifier, RemoteKeyState } from "../../src/api/remote.js";

/**
 * SYNTHETIC API test doubles (PHASE 06). Scripted in-memory transports for client unit tests. The real response
 * contract (owner-supplied) is implemented in src/api/bulkupsert-response.ts; tests/helpers/bulkupsert-server.ts
 * serves it from an isolated loopback HTTP server.
 */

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
