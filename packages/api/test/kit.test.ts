import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  base64url,
  createBodyLimits,
  createTokenAuth,
  decodeCursor,
  encodeCursor,
  normaliseIso,
  parse,
  restrictTokenKind,
  type PlatformEnv,
} from "../src";

// Unit tests that need no Workers bindings. The routes against D1 are covered
// by the app that mounts them (Better Everyday: apps/api/test, on workerd).

describe("helpers", () => {
  it("base64url has no padding or +/", () => {
    expect(base64url(new Uint8Array([251, 255, 191]))).toBe("-_-_");
  });
  it("cursors round-trip and a bad one is a 400", async () => {
    expect(decodeCursor(encodeCursor({ a: 1 }))).toEqual({ a: 1 });
    try {
      decodeCursor("%%%");
      expect.unreachable();
    } catch (e) {
      const res = (e as { getResponse(): Response }).getResponse();
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_cursor" });
    }
  });
  it("parse lists the issues", async () => {
    try {
      parse(z.object({ n: z.number() }), { n: "x" });
      expect.unreachable();
    } catch (e) {
      const res = (e as { getResponse(): Response }).getResponse();
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string; issues: { path: string }[] };
      expect(body.error).toBe("invalid_request");
      expect(body.issues[0]?.path).toBe("n");
    }
  });
  it("normaliseIso falls back to now", () => {
    expect(normaliseIso("2026-01-02T03:04:05+01:00")).toBe("2026-01-02T02:04:05.000Z");
    expect(Number.isNaN(Date.parse(normaliseIso("nope")))).toBe(false);
  });
});

describe("createBodyLimits", () => {
  const app = new Hono<PlatformEnv>();
  app.use(
    "*",
    createBodyLimits({
      defaultMaxSize: 10,
      rules: [
        { method: "PUT", path: /^\/media\//, maxSize: 100, requireLength: true },
        { method: "POST", path: /^\/bulk$/, maxSize: 50 },
      ],
    }),
  );
  app.all("*", async (c) => c.json({ size: (await c.req.text()).length }));
  const send = (method: string, path: string, size: number, headers: Record<string, string> = {}) =>
    app.request(path, { method, body: "x".repeat(size), headers: { "Content-Length": String(size), ...headers } });

  it("applies the default limit", async () => {
    expect((await send("POST", "/other", 10)).status).toBe(200);
    const res = await send("POST", "/other", 11);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "payload_too_large" });
  });
  it("applies a rule, also with a trailing slash", async () => {
    expect((await send("POST", "/bulk", 50)).status).toBe(200);
    expect((await send("POST", "/bulk/", 50)).status).toBe(200);
    expect((await send("POST", "/bulk", 51)).status).toBe(413);
    expect((await send("PUT", "/bulk", 11)).status).toBe(413);
  });
  it("requires Content-Length where asked", async () => {
    const res = await app.request("/media/a", { method: "PUT", body: "abc" });
    expect(res.status).toBe(411);
    expect(await res.json()).toEqual({ error: "length_required" });
    expect((await send("PUT", "/media/a", 100)).status).toBe(200);
    expect((await send("PUT", "/media/a", 101)).status).toBe(413);
  });
});

describe("createTokenAuth", () => {
  it("needs a device kind", () => {
    expect(() => createTokenAuth({ prefix: "x", kinds: { service: "svc" } as never })).toThrow(/device/);
  });
  it("builds the kind schemas in the order given", () => {
    const auth = createTokenAuth({ prefix: "be", kinds: { device: "dev", service: "svc", worker: "wrk" } });
    expect(auth.CreateTokenRequest.parse({ name: "n", kind: "worker" })).toEqual({ name: "n", kind: "worker" });
    const r = auth.TokenKind.safeParse("setup");
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toContain("'device' | 'service' | 'worker'");
  });
  it("answers 401 without a token", async () => {
    const auth = createTokenAuth({ prefix: "be", kinds: { device: "dev" } });
    const app = new Hono<PlatformEnv>().use("*", auth.requireAuth).get("/", (c) => c.text("ok"));
    const res = await app.request("/");
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toBe("Bearer");
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });
});

describe("restrictTokenKind", () => {
  const app = new Hono<PlatformEnv>();
  app.use("*", async (c, next) => {
    c.set("auth", { tokenId: "t", kind: c.req.header("x-kind") ?? "device" });
    return next();
  });
  app.use("*", restrictTokenKind({ kind: "worker", allowPrefixes: ["/v1/worker/"], allowed: [["GET", /^\/v1\/items$/]] }));
  app.all("*", (c) => c.text("ok"));
  const call = (method: string, path: string, kind: string) => app.request(path, { method, headers: { "x-kind": kind } });

  it("lets other kinds through", async () => {
    expect((await call("POST", "/v1/anything", "device")).status).toBe(200);
  });
  it("limits the kind to its prefixes and allow-list", async () => {
    expect((await call("POST", "/v1/worker/jobs/claim", "worker")).status).toBe(200);
    expect((await call("GET", "/v1/items/", "worker")).status).toBe(200);
    expect((await call("HEAD", "/v1/items", "worker")).status).toBe(200);
    const res = await call("POST", "/v1/items", "worker");
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "forbidden" });
  });
});
