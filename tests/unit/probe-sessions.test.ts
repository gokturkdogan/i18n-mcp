import { describe, expect, it } from "vitest";
import { createProbeSessionStore, MAX_PROBE_SESSIONS, PROBE_SESSION_TTL_MS } from "../../src/diagnostics/probe-sessions.js";

describe("probe session store (FIX-001 fallback correlation)", () => {
  it("creates distinct server-generated UUID v4 sessions", () => {
    const store = createProbeSessionStore();
    const a = store.create();
    const b = store.create();
    expect(a.id).not.toBe(b.id);
    expect(a.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(store.lookup(a.id)).toMatchObject({ ok: true, session: { id: a.id } });
  });

  it("fails closed for malformed, unknown and expired IDs", () => {
    let now = 1_000;
    const store = createProbeSessionStore(() => now);
    const s = store.create();
    expect(store.lookup("latest")).toEqual({ ok: false, reason: "malformed" });
    expect(store.lookup("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee")).toEqual({ ok: false, reason: "unknown" });
    now += PROBE_SESSION_TTL_MS;
    expect(store.lookup(s.id)).toEqual({ ok: false, reason: "expired" });
  });

  it("bounds memory by evicting the oldest sessions", () => {
    const store = createProbeSessionStore();
    const first = store.create();
    for (let i = 0; i < MAX_PROBE_SESSIONS; i += 1) store.create();
    expect(store.size()).toBe(MAX_PROBE_SESSIONS);
    expect(store.lookup(first.id)).toEqual({ ok: false, reason: "unknown" });
  });
});
