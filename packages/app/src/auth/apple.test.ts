import { signInWithApple, isAppleSignInAvailable } from "./apple";

const res = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;
const OK_BODY = { token: "be_dev_secret", tokenId: "t1", ownerBound: true };
const JWT = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.signaturesignature";

function setup(opts: { cred?: unknown; signInError?: unknown; reply?: () => Response | Promise<Response> } = {}) {
  const signInAsync = jest.fn(async () => {
    if (opts.signInError) throw opts.signInError;
    return opts.cred ?? { identityToken: JWT };
  });
  const calls: { url: string; body: any }[] = [];
  const fetchImpl = jest.fn(async (url: string, init: any) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return (opts.reply ?? (() => res(OK_BODY)))();
  });
  const loadModule = jest.fn(() => ({ signInAsync, isAvailableAsync: async () => true }) as never);
  const deps = { platform: "ios", loadModule, fetchImpl: fetchImpl as unknown as typeof fetch, baseUrl: "https://api.test", deviceName: () => "Test iPhone" };
  return { deps, signInAsync, calls, loadModule };
}

describe("signInWithApple", () => {
  it("posts the identity token with the device name and returns the device token", async () => {
    const t = setup();
    const r = await signInWithApple(t.deps);
    expect(r).toEqual({ ok: true, token: "be_dev_secret" });
    expect(t.signInAsync).toHaveBeenCalledWith({ requestedScopes: [] });
    expect(t.calls).toEqual([{ url: "https://api.test/v1/auth/apple", body: { identityToken: JWT, deviceName: "Test iPhone" } }]);
  });

  it("treats cancelling the Apple sheet as cancelled, without a request or message", async () => {
    const t = setup({ signInError: Object.assign(new Error("x"), { code: "ERR_REQUEST_CANCELED" }) });
    const r = await signInWithApple(t.deps);
    expect(r).toEqual({ ok: false, reason: "cancelled", message: "" });
    expect(t.calls).toHaveLength(0);
  });

  it.each([
    [403, "not_owner"],
    [401, "invalid_token"],
    [503, "unavailable"],
    [500, "failed"],
  ])("maps HTTP %i to %s", async (status, reason) => {
    const t = setup({ reply: () => res({ error: "x" }, status) });
    const r = await signInWithApple(t.deps);
    expect(r).toMatchObject({ ok: false, reason });
    expect((r as { message: string }).message).not.toBe("");
  });

  it("reports a thrown fetch as network", async () => {
    const t = setup({
      reply: () => {
        throw new Error("offline");
      },
    });
    expect(await signInWithApple(t.deps)).toMatchObject({ ok: false, reason: "network" });
  });

  it("reports no base url as network", async () => {
    const t = setup();
    expect(await signInWithApple({ ...t.deps, baseUrl: "" })).toMatchObject({ ok: false, reason: "network" });
  });

  it("fails when Apple returns no identity token", async () => {
    const t = setup({ cred: { identityToken: null } });
    expect(await signInWithApple(t.deps)).toMatchObject({ ok: false, reason: "failed" });
    expect(t.calls).toHaveLength(0);
  });

  it("fails on a malformed 200 body", async () => {
    const t = setup({ reply: () => res({ nope: 1 }) });
    expect(await signInWithApple(t.deps)).toMatchObject({ ok: false, reason: "failed" });
  });

  it("is unavailable on web without loading the native module", async () => {
    const t = setup();
    expect(await signInWithApple({ ...t.deps, platform: "web" })).toMatchObject({ ok: false, reason: "unavailable" });
    expect(await isAppleSignInAvailable({ ...t.deps, platform: "web" })).toBe(false);
    expect(await isAppleSignInAvailable({ ...t.deps, platform: "android" })).toBe(false);
    expect(t.loadModule).not.toHaveBeenCalled();
  });
});

describe("isAppleSignInAvailable", () => {
  it("asks the module on iOS and treats a throw as unavailable", async () => {
    const t = setup();
    expect(await isAppleSignInAvailable(t.deps)).toBe(true);
    expect(await isAppleSignInAvailable({ ...t.deps, loadModule: () => { throw new Error("no native"); } })).toBe(false);
  });
});
