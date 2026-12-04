import { createPairingController, type PairingStorage } from "./pairing";
import type { PendingPairing } from "./tokenStore";

const T0 = Date.parse("2026-12-02T10:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

const res = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;
const startBody = (n: number, extra: object = {}) => ({
  pairingId: `p${n}`,
  secret: `s${n}`,
  code: n === 1 ? "KXQF7M2P" : "ABCDEFGH",
  expiresAt: iso(T0 + 600_000),
  pollIntervalSeconds: 3,
  ...extra,
});

function setup(opts: { saved?: PendingPairing | null; routes: (path: string, body: any, call: number) => Response | Promise<Response> }) {
  let saved = opts.saved ?? null;
  const storage: PairingStorage = {
    get: async () => saved,
    set: jest.fn(async (p) => void (saved = p)),
    clear: jest.fn(async () => void (saved = null)),
  };
  const calls: { path: string; body: any }[] = [];
  const fetchImpl = jest.fn(async (url: string, init: any) => {
    const path = url.replace("https://api.test", "");
    const body = JSON.parse(init.body);
    calls.push({ path, body });
    return opts.routes(path, body, calls.length);
  });
  let fg: (() => void) | undefined;
  const unsub = jest.fn();
  const onApproved = jest.fn(async (_t: string) => undefined);
  const c = createPairingController({
    onApproved,
    deviceName: () => "Test phone",
    net: { baseUrl: "https://api.test", fetchImpl: fetchImpl as any },
    storage,
    now: () => Date.now(),
    subscribeForeground: (cb) => {
      fg = cb;
      return unsub;
    },
    retryStartMs: 10_000,
  });
  return { c, storage, calls, onApproved, fetchImpl, foreground: () => fg?.(), unsub, getSaved: () => saved };
}

const count = (calls: { path: string }[], p: string) => calls.filter((x) => x.path === p).length;
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const tick = async (ms: number) => {
  await jest.advanceTimersByTimeAsync(ms);
  await flush();
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(T0);
});
afterEach(() => jest.useRealTimers());

test("happy path: start, pending, approved -> token handed over, pairing cleared, done", async () => {
  let claims = 0;
  const t = setup({
    routes: (path) => {
      if (path === "/v1/auth/pair/start") return res(startBody(1));
      claims++;
      return claims < 2 ? res({ status: "pending", expiresAt: iso(T0 + 600_000) }) : res({ status: "approved", token: "be_dev_abc", tokenId: "t1" });
    },
  });
  await t.c.start();
  expect(t.calls[0]).toEqual({ path: "/v1/auth/pair/start", body: { deviceName: "Test phone" } });
  expect(t.c.getState()).toMatchObject({ status: "waiting", code: "KXQF7M2P", offline: false });
  expect(t.getSaved()).toMatchObject({ pairingId: "p1", secret: "s1", code: "KXQF7M2P" });
  await tick(3000);
  expect(t.calls[1]).toEqual({ path: "/v1/auth/pair/claim", body: { pairingId: "p1", secret: "s1" } });
  expect(t.c.getState().status).toBe("waiting");
  await tick(3000);
  expect(t.onApproved).toHaveBeenCalledWith("be_dev_abc");
  expect(t.getSaved()).toBeNull();
  expect(t.c.getState()).toEqual({ status: "done" });
  await tick(30_000);
  expect(count(t.calls, "/v1/auth/pair/claim")).toBe(2);
});

test("a saved unexpired pairing is reused without calling start", async () => {
  const saved = { pairingId: "p9", secret: "s9", code: "KXQF7M2P", expiresAt: iso(T0 + 300_000), pollIntervalSeconds: 3 };
  const t = setup({ saved, routes: () => res({ status: "pending", expiresAt: saved.expiresAt }) });
  await t.c.start();
  await flush();
  expect(count(t.calls, "/v1/auth/pair/start")).toBe(0);
  expect(t.c.getState()).toMatchObject({ status: "waiting", code: "KXQF7M2P" });
  expect(t.calls[0]).toEqual({ path: "/v1/auth/pair/claim", body: { pairingId: "p9", secret: "s9" } });
});

test("an expired saved pairing is discarded and a new one started", async () => {
  const saved = { pairingId: "p9", secret: "s9", code: "ZZZZZZZZ", expiresAt: iso(T0 - 1000), pollIntervalSeconds: 3 };
  const t = setup({ saved, routes: () => res(startBody(1)) });
  await t.c.start();
  expect(t.storage.clear).toHaveBeenCalled();
  expect(t.calls.map((x) => x.path)).toEqual(["/v1/auth/pair/start"]);
  expect(t.c.getState()).toMatchObject({ status: "waiting", code: "KXQF7M2P" });
});

test.each([
  ["claim expired", () => res({ status: "expired" })],
  ["claim 404", () => res({ error: "not_found" }, 404)],
])("%s leads to exactly one fresh start", async (_n, claimRes) => {
  let starts = 0;
  const t = setup({
    routes: (path) => {
      if (path === "/v1/auth/pair/start") return res(startBody(++starts));
      return claimRes();
    },
  });
  await t.c.start();
  await tick(3000);
  expect(starts).toBe(2);
  expect(t.c.getState()).toMatchObject({ status: "waiting", code: "ABCDEFGH" });
  expect(t.getSaved()).toMatchObject({ pairingId: "p2" });
  // The second one is also gone: no third start, the screen says expired.
  await tick(3000);
  expect(starts).toBe(2);
  expect(t.c.getState()).toEqual({ status: "expired" });
  expect(t.getSaved()).toBeNull();
  // "Get a new code" starts again.
  await t.c.restart();
  expect(starts).toBe(3);
});

test("a network error while polling keeps the same code and retries on the next tick", async () => {
  let n = 0;
  const t = setup({
    routes: (path) => {
      if (path === "/v1/auth/pair/start") return res(startBody(1));
      n++;
      if (n === 1) throw new Error("offline");
      return res({ status: "pending", expiresAt: iso(T0 + 600_000) });
    },
  });
  await t.c.start();
  await tick(3000);
  expect(t.c.getState()).toMatchObject({ status: "waiting", code: "KXQF7M2P", offline: true });
  await tick(3000);
  expect(t.c.getState()).toMatchObject({ status: "waiting", code: "KXQF7M2P", offline: false });
  expect(count(t.calls, "/v1/auth/pair/start")).toBe(1);
  expect(t.getSaved()).toMatchObject({ pairingId: "p1" });
});

test("429 on start gives the error state and does not retry on its own", async () => {
  const t = setup({ routes: () => res({ error: "too_many" }, 429) });
  await t.c.start();
  expect(t.c.getState()).toMatchObject({ status: "error", retrying: false });
  await tick(60_000);
  expect(t.calls).toHaveLength(1);
});

test("offline start shows the error state and retries", async () => {
  let n = 0;
  const t = setup({
    routes: () => {
      if (++n === 1) throw new Error("offline");
      return res(startBody(1));
    },
  });
  await t.c.start();
  expect(t.c.getState()).toEqual({ status: "error", message: "No connection. Trying again.", retrying: true });
  await tick(10_000);
  expect(t.c.getState()).toMatchObject({ status: "waiting", code: "KXQF7M2P" });
});

test("returning to the foreground polls at once", async () => {
  const t = setup({
    routes: (path) => (path === "/v1/auth/pair/start" ? res(startBody(1)) : res({ status: "pending", expiresAt: iso(T0 + 600_000) })),
  });
  await t.c.start();
  expect(count(t.calls, "/v1/auth/pair/claim")).toBe(0);
  t.foreground();
  await flush();
  expect(count(t.calls, "/v1/auth/pair/claim")).toBe(1);
});

test("stop() cancels timers and the foreground listener; the saved pairing stays", async () => {
  const t = setup({
    routes: (path) => (path === "/v1/auth/pair/start" ? res(startBody(1)) : res({ status: "pending", expiresAt: iso(T0 + 600_000) })),
  });
  await t.c.start();
  t.c.stop();
  await tick(60_000);
  expect(count(t.calls, "/v1/auth/pair/claim")).toBe(0);
  expect(t.unsub).toHaveBeenCalled();
  expect(t.getSaved()).toMatchObject({ pairingId: "p1" });
});
