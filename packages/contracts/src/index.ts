import { z } from "zod";

/**
 * Platform API contract: the endpoints every personal app built on the
 * platform has (health, telemetry, error log, Sign in with Apple, device
 * pairing, the widget's today summary, background jobs, MCP tools) and the local-day helpers. App-specific contracts live in each app's own shared package.
 */
export * from "./errors";
export * from "./pairing";
export * from "./appleAuth";
export * from "./today";
export * from "./jobs";
export * from "./time";
export * from "./mcp";
export * from "./events";
export * from "./files";
export * from "./memory";

/** Client/server performance and behaviour events, used for introspection. */
export const TelemetryEvent = z.object({
  name: z.string().max(64),
  /** Milliseconds, counts, etc. */
  value: z.number(),
  tags: z.record(z.string().max(128)).optional(),
  at: z.string().optional(),
});
export type TelemetryEvent = z.infer<typeof TelemetryEvent>;

export const HealthResponse = z.object({
  ok: z.boolean(),
  version: z.string(),
  environment: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;
