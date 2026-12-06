/**
 * @platform/api: the Hono-on-Workers kit every personal app shares (request
 * log, CORS, body limits, /health, bearer tokens, Sign in with Apple, device
 * pairing, error log + cron/queue recording, telemetry, the widget's /v1/today,
 * background jobs, the event log, MCP tools, helpers). See README.md.
 */
export * from "./env";
export * from "./lib";
export * from "./http";
export * from "./bodyLimits";
export * from "./auth";
export * from "./apple";
export * from "./appleAuthRoutes";
export * from "./pairing";
export * from "./errors";
export * from "./errorRoutes";
export * from "./telemetryRoutes";
export * from "./today";
export * from "./jobs";
export * from "./schemas";
export * from "./mcp";
export * from "./mcpRoutes";
export * from "./events";
export * from "./files";
