import { z } from "zod";

/**
 * Error log (`GET|POST /v1/errors`). The API records unhandled request errors
 * (`http`), failed cron runs (`cron`) and failed queue batches (`queue`); the
 * app reports its own JS errors with POST (`app`). Rows are kept 30 days.
 */

export const ErrorSource = z.enum(["http", "cron", "queue", "app"]);
export type ErrorSource = z.infer<typeof ErrorSource>;

/** Stored sizes: longer messages and stacks are cut, not rejected. */
export const ERROR_MESSAGE_MAX = 1024;
export const ERROR_STACK_MAX = 4096;
export const ERROR_DETAIL_MAX = 4096;
export const ERROR_REPORT_MAX = 50;

export const ErrorLogEntry = z.object({
  id: z.number().int(),
  at: z.string(),
  source: ErrorSource,
  requestId: z.string().nullable(),
  method: z.string().nullable(),
  /** The matched route pattern (e.g. `/v1/topics/:id`), else the path. */
  route: z.string().nullable(),
  status: z.number().int().nullable(),
  message: z.string(),
  stack: z.string().nullable(),
  detail: z.unknown().nullable(),
  gitSha: z.string().nullable(),
});
export type ErrorLogEntry = z.infer<typeof ErrorLogEntry>;

/** Heartbeat per cron expression, written on every scheduled run. */
export const CronRun = z.object({
  cron: z.string(),
  lastRunAt: z.string(),
  lastOkAt: z.string().nullable(),
  /** Message of the latest run if it failed; null after a successful run. */
  lastError: z.string().nullable(),
});
export type CronRun = z.infer<typeof CronRun>;

export const ErrorListQuery = z.object({
  sinceMinutes: z.coerce.number().int().min(1).max(60 * 24 * 30).default(60),
  source: ErrorSource.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type ErrorListQuery = z.infer<typeof ErrorListQuery>;

/** Newest first. */
export const ErrorListResponse = z.object({
  errors: z.array(ErrorLogEntry),
  crons: z.array(CronRun),
});
export type ErrorListResponse = z.infer<typeof ErrorListResponse>;

export const ErrorReport = z.object({
  message: z.string().min(1),
  stack: z.string().optional(),
  /** When the error happened on the client; defaults to receipt time. */
  at: z.string().optional(),
  detail: z.unknown().optional(),
});
export type ErrorReport = z.infer<typeof ErrorReport>;

/** App-reported errors; stored with source `app`. */
export const ErrorReportRequest = z.object({
  errors: z.array(ErrorReport).min(1).max(ERROR_REPORT_MAX),
});
export type ErrorReportRequest = z.infer<typeof ErrorReportRequest>;

export const ErrorReportResponse = z.object({ accepted: z.number().int() });
export type ErrorReportResponse = z.infer<typeof ErrorReportResponse>;
