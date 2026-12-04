import type { Context, MiddlewareHandler } from "hono";
import { cors } from "hono/cors";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";
import { HealthResponse } from "@platform/contracts";
import type { PlatformEnv } from "./env";
import { errorParts, recordError } from "./errors";

/**
 * Request id + structured JSON access log (one line per request, visible in
 * `wrangler tail` and Workers Logs). The id is Cloudflare's `cf-ray` when
 * present, sent back as `X-Request-Id`.
 */
export const requestLog = createMiddleware<PlatformEnv>(async (c, next) => {
  const requestId = c.req.header("cf-ray") ?? crypto.randomUUID();
  c.set("requestId", requestId);
  const t0 = performance.now();
  await next();
  const ms = Math.round((performance.now() - t0) * 100) / 100;
  c.header("X-Request-Id", requestId);
  console.log(
    JSON.stringify({
      msg: "request",
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      ms,
      requestId,
      auth: c.get("auth")?.kind,
    }),
  );
});

export interface CorsOptions {
  allowMethods?: string[];
  allowHeaders?: string[];
  exposeHeaders?: string[];
  maxAge?: number;
}

/** CORS with the origins from `CORS_ORIGINS` (comma-separated; `*` or unset = any origin). */
export function corsFromEnv(options: CorsOptions = {}): MiddlewareHandler<PlatformEnv> {
  const {
    allowMethods = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders = ["Authorization", "Content-Type", "Range", "If-None-Match"],
    exposeHeaders = ["Server-Timing", "X-Request-Id", "ETag", "Content-Range"],
    maxAge = 86400,
  } = options;
  return async (c, next) => {
    const allowed = (c.env.CORS_ORIGINS ?? "*").split(",").map((s) => s.trim()).filter(Boolean);
    return cors({
      origin: allowed.includes("*") ? "*" : allowed,
      allowMethods,
      allowHeaders,
      exposeHeaders,
      maxAge,
    })(c, next);
  };
}

/** GET /health: `{ok, version: GIT_SHA || "dev", environment: ENVIRONMENT || "unknown"}`. */
export const healthHandler = (c: Context<PlatformEnv>) =>
  c.json(
    HealthResponse.parse({ ok: true, version: c.env.GIT_SHA || "dev", environment: c.env.ENVIRONMENT || "unknown" }),
  );

/** 404 `{error: "not_found"}`. */
export const notFoundHandler = <E extends PlatformEnv>(c: Context<E>) => c.json({ error: "not_found" }, 404);

/**
 * onError (generic so any app env that extends PlatformEnv can pass it): HTTPExceptions answer as thrown; anything else is logged
 * (`unhandled_error`), stored in `error_log` (source `http`) and answered 500
 * `{error: "internal_error", requestId}`.
 */
export const errorHandler = async <E extends PlatformEnv>(err: Error | HTTPException, c: Context<E>) => {
  if (err instanceof HTTPException) return err.getResponse();
  const requestId = c.get("requestId");
  const { message, stack } = errorParts(err);
  console.error(
    JSON.stringify({
      msg: "unhandled_error",
      method: c.req.method,
      path: c.req.path,
      requestId,
      error: message,
      stack,
    }),
  );
  // The last matched route is the endpoint's pattern; a wildcard means only middleware matched.
  const pattern = routePath(c, -1);
  const write = recordError(c.env, {
    source: "http",
    message,
    stack,
    requestId,
    method: c.req.method,
    route: pattern && !pattern.includes("*") ? pattern : c.req.path,
    status: 500,
  });
  try {
    c.executionCtx.waitUntil(write);
  } catch {
    await write; // no ExecutionContext (e.g. app.request in unit tests)
  }
  return c.json({ error: "internal_error", requestId }, 500);
};
