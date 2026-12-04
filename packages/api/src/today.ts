import { Hono, type Context, type MiddlewareHandler } from "hono";
import { TodaySummary, WIDGET_TOKEN_KIND } from "@platform/contracts";
import { restrictTokenKind } from "./auth";
import type { PlatformEnv } from "./env";
import { sha256Hex } from "./lib";

/**
 * `GET /v1/today` for the home-screen widget. The app builds its summary; this
 * checks it against the `TodaySummary` contract, caches it for a minute in the
 * client, and answers 304 when nothing but `generatedAt` changed.
 */

/** Cache-Control of every /v1/today answer (also the 304). */
export const TODAY_CACHE_CONTROL = "private, max-age=60";

/** Quoted strong ETag over a parsed summary (schema key order) without `generatedAt`, which changes on every build. */
export async function todayEtag(summary: TodaySummary): Promise<string> {
  const { generatedAt: _generatedAt, ...rest } = summary;
  return `"${(await sha256Hex(JSON.stringify(rest))).slice(0, 32)}"`;
}

/** True when an If-None-Match header (a list, `*`, weak or strong) matches `etag`. */
export function etagMatches(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch.split(",").some((t) => {
    const tag = t.trim();
    return tag === "*" || tag.replace(/^W\//, "") === etag;
  });
}

/**
 * Returns a Hono app with `GET /` (mount at `/v1/today`, after `requireAuth`).
 * `build` returns the app's summary; one that does not parse is logged
 * `today_invalid` (with the issue paths) and thrown, so the app's `errorHandler`
 * answers 500 `internal_error` and stores it in `error_log`.
 */
export function createTodayRoute<E extends PlatformEnv = PlatformEnv>(
  build: (c: Context<E>) => Promise<TodaySummary>,
): Hono<E> {
  return new Hono<E>().get("/", async (c) => {
    const built = await build(c);
    const parsed = TodaySummary.safeParse(built);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
      console.error(JSON.stringify({ msg: "today_invalid", requestId: c.get("requestId"), issues }));
      throw new Error(`today_invalid: ${issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
    }
    const summary = parsed.data;
    const etag = await todayEtag(summary);
    c.header("Cache-Control", TODAY_CACHE_CONTROL);
    c.header("ETag", etag);
    if (etagMatches(c.req.header("If-None-Match"), etag)) return c.body(null, 304);
    return c.json(summary);
  });
}

/** Limits `widget` tokens to `GET /v1/today` (403 otherwise). Mount after `requireAuth`. */
export function widgetTokenRestriction(): MiddlewareHandler<PlatformEnv> {
  return restrictTokenKind({ kind: WIDGET_TOKEN_KIND, allowed: [["GET", /^\/v1\/today$/]] });
}
