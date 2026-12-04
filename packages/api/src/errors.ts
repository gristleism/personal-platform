import { ERROR_DETAIL_MAX, ERROR_MESSAGE_MAX, ERROR_STACK_MAX, type ErrorSource } from "@platform/contracts";
import type { PlatformBindings } from "./env";

/**
 * Queryable error log (`error_log`, read with GET /v1/errors) and the cron
 * heartbeat (`cron_runs`). Nothing here ever throws: a failed write falls back
 * to console.error so the original failure still reaches Workers Logs.
 */

export const ERROR_RETENTION_DAYS = 30;

export interface ErrorRecord {
  source: ErrorSource;
  message: string;
  stack?: string | null;
  at?: string;
  requestId?: string | null;
  method?: string | null;
  route?: string | null;
  status?: number | null;
  detail?: unknown;
}

export const truncate = (s: string | null | undefined, max: number): string | null =>
  s == null ? null : s.length > max ? s.slice(0, max) : s;

/** JSON text for the detail column, replaced by a cut preview when it is too large. */
export function detailJson(detail: unknown): string | null {
  if (detail === undefined || detail === null) return null;
  try {
    const s = JSON.stringify(detail);
    if (s === undefined) return null;
    return s.length > ERROR_DETAIL_MAX ? JSON.stringify({ truncated: true, preview: s.slice(0, ERROR_DETAIL_MAX) }) : s;
  } catch {
    return JSON.stringify({ unserializable: String(detail).slice(0, ERROR_DETAIL_MAX) });
  }
}

export function errorStatement(db: D1Database, env: Pick<PlatformBindings, "GIT_SHA">, e: ErrorRecord): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO error_log (at, source, request_id, method, route, status, message, stack, detail, git_sha)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      e.at ?? new Date().toISOString(),
      e.source,
      e.requestId ?? null,
      e.method ?? null,
      e.route ?? null,
      e.status ?? null,
      truncate(e.message || "(no message)", ERROR_MESSAGE_MAX),
      truncate(e.stack, ERROR_STACK_MAX),
      detailJson(e.detail),
      env.GIT_SHA || null,
    );
}

/** Inserts one error_log row. Never throws. */
export async function recordError(env: Pick<PlatformBindings, "DB" | "GIT_SHA">, e: ErrorRecord): Promise<void> {
  try {
    await errorStatement(env.DB, env, e).run();
  } catch (err) {
    console.error(JSON.stringify({ msg: "error_log_write_failed", error: String(err), original: e.message, source: e.source }));
  }
}

export const errorParts = (err: unknown): { message: string; stack: string | null } =>
  err instanceof Error ? { message: err.message, stack: err.stack ?? null } : { message: String(err), stack: null };

/** Upserts the cron heartbeat. lastError is cleared by a successful run. Never throws. */
export async function recordCronRun(db: D1Database, cron: string, error: string | null): Promise<void> {
  const now = new Date().toISOString();
  try {
    await db
      .prepare(
        `INSERT INTO cron_runs (cron, last_run_at, last_ok_at, last_error) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(cron) DO UPDATE SET
           last_run_at = excluded.last_run_at,
           last_ok_at = COALESCE(excluded.last_ok_at, cron_runs.last_ok_at),
           last_error = excluded.last_error`,
      )
      .bind(cron, now, error === null ? now : null, truncate(error, ERROR_MESSAGE_MAX))
      .run();
  } catch (err) {
    console.error(JSON.stringify({ msg: "cron_heartbeat_write_failed", cron, error: String(err) }));
  }
}

/**
 * Runs a scheduled handler, records the heartbeat, and on failure records a
 * `cron` error and rethrows so Cloudflare still marks the invocation failed.
 */
export async function runRecordedCron(
  controller: { cron: string; scheduledTime: number },
  env: Pick<PlatformBindings, "DB" | "GIT_SHA">,
  run: () => Promise<void>,
): Promise<void> {
  try {
    await run();
  } catch (err) {
    const { message, stack } = errorParts(err);
    console.error(JSON.stringify({ msg: "cron_failed", cron: controller.cron, error: message, stack }));
    await Promise.all([
      recordError(env, {
        source: "cron",
        message,
        stack,
        detail: { cron: controller.cron, scheduledTime: new Date(controller.scheduledTime).toISOString() },
      }),
      recordCronRun(env.DB, controller.cron, message),
    ]);
    throw err;
  }
  await recordCronRun(env.DB, controller.cron, null);
}

/** Runs a queue batch handler; on failure records a `queue` error and rethrows (Cloudflare retries the batch). */
export async function runRecordedQueue(
  batch: { queue: string; messages: readonly { id: string }[] },
  env: Pick<PlatformBindings, "DB" | "GIT_SHA">,
  run: () => Promise<void>,
): Promise<void> {
  try {
    await run();
  } catch (err) {
    const { message, stack } = errorParts(err);
    console.error(JSON.stringify({ msg: "queue_failed", queue: batch.queue, error: message, stack }));
    await recordError(env, {
      source: "queue",
      message,
      stack,
      detail: { queue: batch.queue, messages: batch.messages.length, messageIds: batch.messages.slice(0, 20).map((m) => m.id) },
    });
    throw err;
  }
}

/** Prunes error_log rows older than the retention window (5-minute maintenance cron). */
export function pruneErrorsStatement(db: D1Database, nowMs: number): D1PreparedStatement {
  return db.prepare("DELETE FROM error_log WHERE at < ?").bind(new Date(nowMs - ERROR_RETENTION_DAYS * 86_400_000).toISOString());
}
