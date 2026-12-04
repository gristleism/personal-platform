import type { Context, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import type { PlatformEnv } from "./env";

const MB = 1024 * 1024;
/** Default limit for JSON routes. */
export const JSON_BODY_LIMIT = 1 * MB;

export interface BodyLimitRule {
  method: string;
  /** Matched against the path as sent and against the path without trailing slashes. */
  path: RegExp;
  maxSize: number;
  /**
   * The request must declare Content-Length (411 `length_required`
   * otherwise), so a streamed body (e.g. an upload passed on to R2) is
   * checked from the header without being buffered.
   */
  requireLength?: boolean;
}

export interface BodyLimitOptions {
  /** Limit for every request no rule matches (default 1 MB). */
  defaultMaxSize?: number;
  /** Checked in order; the first match wins. */
  rules?: BodyLimitRule[];
}

const tooLarge = (c: Context) => c.json({ error: "payload_too_large" }, 413);

/**
 * Request body limits. Over-limit answers 413 {error: "payload_too_large"}.
 * Mount it before anything reads a body (public routes included).
 */
export function createBodyLimits(options: BodyLimitOptions = {}): MiddlewareHandler<PlatformEnv> {
  const fallback = bodyLimit({ maxSize: options.defaultMaxSize ?? JSON_BODY_LIMIT, onError: tooLarge });
  const rules = (options.rules ?? []).map((r) => ({ ...r, limit: bodyLimit({ maxSize: r.maxSize, onError: tooLarge }) }));
  return createMiddleware<PlatformEnv>(async (c, next) => {
    const { method, path } = c.req;
    const stripped = path.replace(/\/+$/, "");
    const rule = rules.find((r) => r.method === method && (r.path.test(path) || r.path.test(stripped)));
    if (!rule) return fallback(c, next);
    if (rule.requireLength && !c.req.header("Content-Length")) return c.json({ error: "length_required" }, 411);
    return rule.limit(c, next);
  });
}
