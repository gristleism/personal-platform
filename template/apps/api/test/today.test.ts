import { TodaySummary } from "@app/shared";
import { describe, expect, it } from "vitest";
import { APP_NAME, APP_SLUG, TOKEN_PREFIX } from "../src/appInfo";
import { call, mintToken } from "./helpers";

describe("GET /v1/today", () => {
  it("answers the app's summary with cache headers, and 304 for the same ETag", async () => {
    const dev = await mintToken("device");
    const res = await call("/v1/today", { token: dev.token });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=60");
    const body = TodaySummary.parse(await res.json());
    expect(body.app).toEqual({ id: APP_SLUG, name: APP_NAME });
    expect(body.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const etag = res.headers.get("ETag")!;
    expect((await call("/v1/today", { token: dev.token, headers: { "If-None-Match": etag } })).status).toBe(304);
  });

  it("needs a token", async () => {
    expect((await call("/v1/today")).status).toBe(401);
  });
});

describe("widget tokens", () => {
  it("are minted by the app and may only GET /v1/today", async () => {
    const dev = await mintToken("device");
    const res = await call("/v1/auth/tokens", { method: "POST", token: dev.token, json: { name: "Home widget", kind: "widget" } });
    expect(res.status).toBe(201);
    const widget = (await res.json()) as { token: string };
    expect(widget.token.startsWith(`${TOKEN_PREFIX}_wdg_`)).toBe(true);
    expect((await call("/v1/today", { token: widget.token })).status).toBe(200);
    expect((await call("/v1/me", { token: widget.token })).status).toBe(403);
    expect((await call("/v1/auth/tokens", { token: widget.token })).status).toBe(403);
    expect((await call("/v1/telemetry", { method: "POST", token: widget.token, json: { events: [] } })).status).toBe(403);
  });
});
