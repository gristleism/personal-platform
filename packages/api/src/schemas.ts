import { z } from "zod";
import { TelemetryEvent } from "@platform/contracts";

/** Request/response shapes of the telemetry routes (token schemas come from createTokenAuth). */

export const TelemetryBatch = z.union([
  z.object({ events: z.array(TelemetryEvent).min(1).max(500) }),
  z.array(TelemetryEvent).min(1).max(500).transform((events) => ({ events })),
]);

export const TelemetrySummaryQuery = z.object({
  name: z.string().min(1).max(64),
  sinceMinutes: z.coerce.number().int().min(1).max(60 * 24 * 90).default(60),
});
export const TelemetrySummary = z.object({
  name: z.string(),
  sinceMinutes: z.number(),
  count: z.number(),
  avg: z.number().nullable(),
  p50: z.number().nullable(),
  p95: z.number().nullable(),
});
