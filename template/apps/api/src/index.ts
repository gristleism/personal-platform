import { Hono } from "hono";
import {
  corsFromEnv,
  createAppleAuthRoutes,
  createPairingRoutes,
  errorHandler,
  errorRoutes,
  healthHandler,
  notFoundHandler,
  requestLog,
  runRecordedCron,
  telemetryRoutes,
} from "@platform/api";
import { authRoutes, requireAuth, restrictWidgetTokens, tokenAuth } from "./auth";
import { limitBodies } from "./bodyLimits";
import { handleScheduled } from "./cron";
import type { AppEnv, Bindings } from "./env";
import { meRoutes } from "./routes/me";
import { todayRoutes } from "./routes/today";

const pairing = createPairingRoutes(tokenAuth);

const app = new Hono<AppEnv>();

// Request id + one structured JSON access log line per request (`wrangler tail`, Workers Logs).
app.use("*", requestLog);
app.use("*", corsFromEnv());

app.get("/health", healthHandler);

// Body size limits (413 payload_too_large) before anything reads a body, public routes included.
app.use("/v1/*", limitBodies);

// Unauthenticated: pairing start/claim and Sign in with Apple (the Apple identity token is the credential).
app.route("/v1/auth/pair", pairing.publicRoutes);
app.route("/v1/auth/apple", createAppleAuthRoutes(tokenAuth));

app.use("/v1/*", requireAuth);
// Widget tokens may only GET /v1/today; before every other route so none is reachable with one.
app.use("/v1/*", restrictWidgetTokens);
app.route("/v1/auth/pair", pairing.approveRoutes);
app.route("/v1/auth", authRoutes);
app.route("/v1/telemetry", telemetryRoutes);
app.route("/v1/errors", errorRoutes);
app.route("/v1/me", meRoutes);
app.route("/v1/today", todayRoutes);
// The app's own routes go here (contracts in packages/shared).

app.notFound(notFoundHandler);
app.onError(errorHandler);

export { app };
// The MCP gateway's way in (service binding with entrypoint "McpEntrypoint").
export { McpEntrypoint } from "./mcp";

export default {
  fetch: app.fetch,
  async scheduled(controller, env, _ctx) {
    await runRecordedCron(controller, env, () => handleScheduled(controller, env));
  },
} satisfies ExportedHandler<Bindings>;
