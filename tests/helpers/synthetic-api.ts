import type { Transport, TransportRequest, TransportResult } from "../../src/api/client.js";

/**
 * SYNTHETIC API test doubles. Scripted in-memory transports for client unit tests. The real response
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
