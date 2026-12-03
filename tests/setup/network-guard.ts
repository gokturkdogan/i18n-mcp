import net from "node:net";

/**
 * AC-025: automated tests must never reach a real network destination.
 * Any fetch or TCP connection to a non-loopback host fails the test.
 * (Child processes are not covered here; the side-effect tests additionally
 * prove that the server source contains no network code at all.)
 */

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1"]);

export const blockedAttempts: string[] = [];

function assertLoopback(host: string | undefined, what: string): void {
  if (host !== undefined && !LOOPBACK.has(host)) {
    blockedAttempts.push(`${what}:${host}`);
    throw new Error(`Network access blocked in tests (${what} to ${host}).`);
  }
}

globalThis.fetch = (input: string | URL | Request): Promise<Response> => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  assertLoopback(url.hostname, "fetch");
  return Promise.reject(new Error("fetch is disabled in tests."));
};

type ConnectFn = (this: net.Socket, ...args: unknown[]) => net.Socket;
const originalConnect = Reflect.get(net.Socket.prototype, "connect") as ConnectFn;
function guardedConnect(this: net.Socket, ...args: unknown[]): net.Socket {
  const first = args[0] as { host?: string; path?: string } | number | string | undefined;
  if (typeof first === "object" && first !== null && first.path === undefined) assertLoopback(first.host ?? "localhost", "tcp");
  if (typeof first === "number") assertLoopback(typeof args[1] === "string" ? args[1] : "localhost", "tcp");
  return originalConnect.apply(this, args);
}
Reflect.set(net.Socket.prototype, "connect", guardedConnect);
