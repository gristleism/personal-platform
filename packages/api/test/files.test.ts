import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { StoredFile } from "@platform/contracts";
import { createFileRoutes, createJobRoutes, errorHandler, notFoundHandler, sniffMatches, workerTokenRestriction, type PlatformEnv } from "../src";
import { memoryR2 } from "./memoryR2";
import { sqliteD1 } from "./sqliteD1";

type Kind = "device" | "worker";
const PDF = new TextEncoder().encode("%PDF-1.7\n% a tiny report\n");
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

function makeApp(withBucket = true) {
  const { db } = sqliteD1();
  const r2 = memoryR2();
  type B = PlatformEnv["Bindings"] & { FILES?: R2Bucket };
  const files = createFileRoutes<B>({ bucket: (env) => env.FILES, maxBytes: 1000 });
  const { jobRoutes, workerRoutes } = createJobRoutes({ pollIntervalMs: 20, files: { bucket: (env) => (env as B).FILES } });
  const app = new Hono<PlatformEnv<string, B>>();
  app.use("/v1/*", async (c, next) => {
    c.set("auth", { tokenId: "t", kind: (c.req.header("x-kind") ?? "device") as Kind });
    return next();
  });
  app.use("/v1/*", workerTokenRestriction());
  app.route("/v1/files", files);
  app.route("/v1/jobs", jobRoutes);
  app.route("/v1/worker/jobs", workerRoutes);
  app.notFound(notFoundHandler);
  app.onError(errorHandler);
  const env = { DB: db, ...(withBucket ? { FILES: r2.bucket } : {}) } as unknown as B;
  const req = (method: string, path: string, init: { body?: BodyInit; headers?: Record<string, string>; kind?: Kind } = {}) =>
    app.request(path, { method, body: init.body, headers: { "x-kind": init.kind ?? "device", ...init.headers } }, env);
  const upload = (bytes: Uint8Array, type: string, name?: string) =>
    req("POST", `/v1/files${name ? `?name=${encodeURIComponent(name)}` : ""}`, {
      body: bytes,
      headers: { "content-type": type, "content-length": String(bytes.byteLength) },
    });
  return { req, upload, r2 };
}

describe("file routes", () => {
  it("stores a file and reads it back", async () => {
    const t = makeApp();
    const res = await t.upload(PDF, "application/pdf", "Quest 2026-11-14.pdf");
    expect(res.status).toBe(201);
    const file = StoredFile.parse(await res.json());
    expect(file).toMatchObject({ contentType: "application/pdf", size: PDF.byteLength, name: "Quest 2026-11-14.pdf" });
    const got = await t.req("GET", `/v1/files/${file.id}`);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("application/pdf");
    expect(got.headers.get("cache-control")).toContain("private");
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(PDF);
    const etag = got.headers.get("etag")!;
    expect((await t.req("GET", `/v1/files/${file.id}`, { headers: { "if-none-match": etag } })).status).toBe(304);
    expect(await (await t.req("GET", `/v1/files/${file.id}/info`)).json()).toEqual(file);
    expect((await t.req("DELETE", `/v1/files/${file.id}`)).status).toBe(204);
    expect((await t.req("GET", `/v1/files/${file.id}`)).status).toBe(404);
    expect((await t.req("DELETE", `/v1/files/${file.id}`)).status).toBe(204);
  });

  it("refuses wrong types, mismatched bytes, empty and oversized files", async () => {
    const t = makeApp();
    expect((await t.upload(PDF, "text/html")).status).toBe(415);
    const mismatch = await t.upload(PDF, "image/png");
    expect(mismatch.status).toBe(415);
    expect(await mismatch.json()).toMatchObject({ error: "content_mismatch" });
    expect((await t.upload(PNG, "image/png")).status).toBe(201);
    expect((await t.upload(new Uint8Array(), "image/png")).status).toBe(400);
    expect((await t.upload(new Uint8Array(1001), "application/pdf")).status).toBe(413);
    expect((await t.req("GET", "/v1/files/not-an-id")).status).toBe(404);
  });

  it("answers 503 without a bucket", async () => {
    const t = makeApp(false);
    expect((await t.upload(PDF, "application/pdf")).status).toBe(503);
  });

  it("keeps worker tokens out", async () => {
    const t = makeApp();
    expect((await t.req("GET", "/v1/files/file_aaaaaaaaaaaaaaaaaaaaaa", { kind: "worker" })).status).toBe(403);
  });

  it("sniffs the common types", () => {
    expect(sniffMatches("image/jpeg", new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(sniffMatches("image/webp", new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe(true);
    expect(sniffMatches("image/heic", new TextEncoder().encode("\0\0\0\x18ftypheic\0\0"))).toBe(true);
    expect(sniffMatches("image/heic", PNG)).toBe(false);
  });
});

describe("job files", () => {
  it("lets the worker holding a job read the files it names, nothing else", async () => {
    const t = makeApp();
    const a = StoredFile.parse(await (await t.upload(PDF, "application/pdf")).json());
    const b = StoredFile.parse(await (await t.upload(PNG, "image/png")).json());
    const json = (body: unknown) => ({ body: JSON.stringify(body), headers: { "content-type": "application/json" } });
    const enq = (await (await t.req("POST", "/v1/jobs", json({ type: "read", input: { files: [a.id] } }))).json()) as { id: string };
    const path = (fileId: string, workerId = "w1") => `/v1/worker/jobs/${enq.id}/files/${fileId}?workerId=${workerId}`;
    // Not claimed yet: not running.
    expect((await t.req("GET", path(a.id), { kind: "worker" })).status).toBe(409);
    await t.req("POST", "/v1/worker/jobs/claim", { ...json({ types: ["read"], workerId: "w1" }), kind: "worker" });
    const got = await t.req("GET", path(a.id), { kind: "worker" });
    expect(got.status).toBe(200);
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(PDF);
    expect((await t.req("GET", path(b.id), { kind: "worker" })).status).toBe(404);
    expect((await t.req("GET", path(a.id, "w2"), { kind: "worker" })).status).toBe(409);
  });
});
