import { Hono } from "hono";
import type { AppEnv } from "../env";

/**
 * GET /v1/me: who the token is. The cheapest authenticated route, used by the app to check a pasted token,
 * by `platform-smoke` and the heartbeat (`api.authProbePath` in platform.config.json).
 */
export const meRoutes = new Hono<AppEnv>().get("/", (c) => {
  const auth = c.get("auth");
  return c.json({ kind: auth.kind, tokenId: auth.tokenId, environment: c.env.ENVIRONMENT });
});
