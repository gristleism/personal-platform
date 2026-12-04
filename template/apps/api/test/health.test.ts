import { HealthResponse } from "@app/shared";
import { describe, expect, it } from "vitest";
import { call } from "./helpers";

describe("health", () => {
  it("is public and reports version + environment", async () => {
    const res = await call("/health");
    expect(res.status).toBe(200);
    expect(HealthResponse.parse(await res.json())).toEqual({ ok: true, version: "dev", environment: "test" });
    expect(res.headers.get("X-Request-Id")).toBeTruthy();
  });

  it("answers CORS preflight", async () => {
    const res = await call("/v1/me", {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:8081", "Access-Control-Request-Method": "GET" },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("unknown routes are 404 not_found (after auth)", async () => {
    expect((await call("/nope")).status).toBe(404);
  });
});
