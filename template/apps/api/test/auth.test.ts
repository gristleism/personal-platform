import { env } from "cloudflare:workers";
import { MeResponse, PairingClaimResponse, PairingStartResponse } from "@app/shared";
import { describe, expect, it } from "vitest";
import { TOKEN_PREFIX } from "../src/appInfo";
import { call, mintToken, SETUP_TOKEN } from "./helpers";

const db = env.DB;
const revokeAllDevices = () =>
  db.prepare("UPDATE api_tokens SET revoked_at = ? WHERE kind = 'device' AND revoked_at IS NULL").bind(new Date().toISOString()).run();
const setupMint = (name: string, kind = "device", token = SETUP_TOKEN) =>
  call("/v1/auth/tokens", { method: "POST", token, json: { name, kind } });

describe("token auth", () => {
  it("rejects /v1 requests without or with a bad token; the setup token only mints", async () => {
    expect((await call("/v1/me")).status).toBe(401);
    expect((await call("/v1/me", { token: "nope" })).status).toBe(401);
    expect((await call("/v1/me", { token: SETUP_TOKEN })).status).toBe(401);
  });

  it("bootstraps a device token with the setup token and stores only its hash", async () => {
    await revokeAllDevices();
    const res = await setupMint("iphone");
    expect(res.status).toBe(201);
    const t = (await res.json()) as { id: string; token: string };
    expect(t.token.startsWith(`${TOKEN_PREFIX}_dev_`)).toBe(true);
    const row = await db.prepare("SELECT * FROM api_tokens WHERE id = ?").bind(t.id).first<Record<string, unknown>>();
    expect(row?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(t.token);

    const me = await call("/v1/me", { token: t.token });
    expect(me.status).toBe(200);
    expect(MeResponse.parse(await me.json())).toEqual({ kind: "device", tokenId: t.id, environment: "test" });
  });

  it("locks the setup token once a device token exists", async () => {
    await revokeAllDevices();
    expect((await setupMint("phone")).status).toBe(201);
    const locked = await setupMint("second phone");
    expect(locked.status).toBe(409);
    expect(await locked.json()).toEqual({ error: "already_bootstrapped" });
  });

  it("service tokens work for reads but cannot manage tokens", async () => {
    const svc = await mintToken("service");
    expect(svc.token.startsWith(`${TOKEN_PREFIX}_svc_`)).toBe(true);
    expect((await call("/v1/me", { token: svc.token })).status).toBe(200);
    expect((await call("/v1/auth/tokens", { token: svc.token })).status).toBe(403);
  });

  it("a revoked token is refused", async () => {
    const dev = await mintToken("device");
    expect((await call(`/v1/auth/tokens/${dev.id}`, { method: "DELETE", token: dev.token })).status).toBe(200);
    expect((await call("/v1/me", { token: dev.token })).status).toBe(401);
  });
});

describe("device pairing", () => {
  it("start, approve with a service token, claim the device token once", async () => {
    const svc = await mintToken("service");
    const start = await call("/v1/auth/pair/start", { method: "POST", json: { deviceName: "Test phone" } });
    expect(start.status).toBe(201);
    const p = PairingStartResponse.parse(await start.json());
    const claim = () => call("/v1/auth/pair/claim", { method: "POST", json: { pairingId: p.pairingId, secret: p.secret } });
    expect(PairingClaimResponse.parse(await (await claim()).json()).status).toBe("pending");
    expect((await call("/v1/auth/pair/approve", { method: "POST", token: svc.token, json: { code: p.code } })).status).toBe(200);
    const body = PairingClaimResponse.parse(await (await claim()).json());
    if (body.status !== "approved") throw new Error("expected approved");
    expect((await call("/v1/me", { token: body.token })).status).toBe(200);
    expect((await claim()).status).toBe(404);
  });
});

describe("Sign in with Apple", () => {
  it("rejects a malformed body with 400 invalid_request before calling Apple", async () => {
    const res = await call("/v1/auth/apple", { method: "POST", json: { identityToken: "" } });
    expect(res.status).toBe(400);
  });
});

describe("errors and telemetry", () => {
  it("stores a client error and lists it", async () => {
    const dev = await mintToken("device");
    const post = await call("/v1/errors", { method: "POST", token: dev.token, json: { errors: [{ message: "boom from the app" }] } });
    expect(post.status).toBe(202);
    const list = (await (await call("/v1/errors?source=app", { token: dev.token })).json()) as { errors: { message: string }[] };
    expect(list.errors.some((e) => e.message === "boom from the app")).toBe(true);
  });

  it("telemetry round-trips through the summary", async () => {
    const dev = await mintToken("device");
    const res = await call("/v1/telemetry", { method: "POST", token: dev.token, json: { events: [{ name: "test_metric", value: 12 }] } });
    expect(res.status).toBeLessThan(300);
    const summary = (await (await call("/v1/telemetry/summary?name=test_metric&sinceMinutes=5", { token: dev.token })).json()) as { count: number };
    expect(summary.count).toBe(1);
  });
});
