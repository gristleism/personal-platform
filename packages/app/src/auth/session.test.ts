import { createSession, onSignedIn, onTokenChange } from "./session";

const deps = () => ({
  getToken: jest.fn(async (): Promise<string | null> => null),
  setToken: jest.fn(async (_t: string) => undefined),
  clearToken: jest.fn(async () => undefined),
  onTokenChange: jest.fn(async () => undefined),
});

test("fixture mode: signed in, storage never touched", async () => {
  const d = deps();
  const s = createSession({ useFixtures: true, ...d });
  expect(s.getStatus()).toBe("signedIn");
  await s.init();
  await s.signOut();
  await s.signIn("be_dev_x");
  expect(s.getStatus()).toBe("signedIn");
  expect(d.getToken).not.toHaveBeenCalled();
  expect(d.setToken).not.toHaveBeenCalled();
  expect(d.clearToken).not.toHaveBeenCalled();
});

test("api mode: no token -> signedOut; token -> signedIn and the token hook runs", async () => {
  const a = deps();
  const out = createSession({ useFixtures: false, ...a });
  expect(out.getStatus()).toBe("loading");
  await out.init();
  expect(out.getStatus()).toBe("signedOut");

  const b = deps();
  b.getToken.mockResolvedValue("be_dev_x");
  const inn = createSession({ useFixtures: false, ...b });
  await inn.init();
  expect(inn.getStatus()).toBe("signedIn");
  expect(b.onTokenChange).toHaveBeenCalled();
});

test("signIn stores the token, runs the token hook, then signs in; signOut clears and notifies", async () => {
  const d = deps();
  const s = createSession({ useFixtures: false, ...d });
  const seen: string[] = [];
  s.subscribe(() => seen.push(s.getStatus()));
  await s.init();
  await s.signIn("be_dev_new");
  expect(d.setToken).toHaveBeenCalledWith("be_dev_new");
  expect(d.setToken.mock.invocationCallOrder[0]).toBeLessThan(d.onTokenChange.mock.invocationCallOrder[0]!);
  await s.signOut();
  expect(d.clearToken).toHaveBeenCalled();
  expect(seen).toEqual(["signedOut", "signedIn", "signedOut"]);
});

test("registered hooks run: token change awaited before signedIn, signed-in hook after", async () => {
  const order: string[] = [];
  const offToken = onTokenChange(async () => void order.push("token"));
  const offIn = onSignedIn(() => void order.push("signedIn"));
  try {
    const s = createSession({ useFixtures: false, getToken: async () => "be_dev_x", setToken: async () => undefined, clearToken: async () => undefined });
    s.subscribe(() => order.push(`status:${s.getStatus()}`));
    await s.init();
    await new Promise((r) => setTimeout(r, 0));
    expect(order).toEqual(["token", "status:signedIn", "signedIn"]);
  } finally {
    offToken();
    offIn();
  }
});

test("a throwing hook never breaks sign-in", async () => {
  const off = onSignedIn(() => {
    throw new Error("boom");
  });
  try {
    const s = createSession({ useFixtures: false, getToken: async () => null, setToken: async () => undefined, clearToken: async () => undefined });
    await s.signIn("t");
    expect(s.getStatus()).toBe("signedIn");
  } finally {
    off();
  }
});

test("a 401 reported through notifyUnauthorized signs the default session out", async () => {
  jest.resetModules();
  process.env.EXPO_PUBLIC_API_URL = "https://api.test";
  delete process.env.EXPO_PUBLIC_USE_FIXTURES;
  const store = new Map<string, string>();
  jest.doMock("./tokenStore", () => ({
    getToken: async () => store.get("t") ?? null,
    setToken: async (t: string) => void store.set("t", t),
    clearToken: async () => void store.delete("t"),
  }));
  try {
    let session!: typeof import("./session");
    let http!: typeof import("../http/client");
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      session = require("./session");
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      http = require("../http/client");
    });
    await session.signIn("be_dev_x");
    expect(session.getSession().getStatus()).toBe("signedIn");
    const h = http.createHttp({ baseUrl: "https://api.test", getToken: async () => "be_dev_x", fetchImpl: (async () => ({ ok: false, status: 401, json: async () => ({}) })) as any });
    await expect(h.request("/v1/anything")).rejects.toMatchObject({ status: 401 });
    await new Promise((r) => setTimeout(r, 0));
    expect(session.getSession().getStatus()).toBe("signedOut");
    expect(store.has("t")).toBe(false);
  } finally {
    delete process.env.EXPO_PUBLIC_API_URL;
    jest.dontMock("./tokenStore");
  }
});
