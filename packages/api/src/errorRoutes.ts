import { Hono } from "hono";
import {
  CronRun,
  ErrorListQuery,
  ErrorLogEntry,
  ErrorReportRequest,
  type ErrorListResponse,
  type ErrorReportResponse,
} from "@platform/contracts";
import { requireKind } from "./auth";
import type { PlatformEnv } from "./env";
import { errorStatement } from "./errors";
import { normaliseIso, parse, readJson } from "./lib";

type ErrorRow = {
  id: number;
  at: string;
  source: string;
  request_id: string | null;
  method: string | null;
  route: string | null;
  status: number | null;
  message: string;
  stack: string | null;
  detail: string | null;
  git_sha: string | null;
};
const toEntry = (r: ErrorRow) =>
  ErrorLogEntry.parse({
    id: r.id,
    at: r.at,
    source: r.source,
    requestId: r.request_id,
    method: r.method,
    route: r.route,
    status: r.status,
    message: r.message,
    stack: r.stack,
    detail: r.detail === null ? null : (JSON.parse(r.detail) as unknown),
    gitSha: r.git_sha,
  });

type CronRow = { cron: string; last_run_at: string; last_ok_at: string | null; last_error: string | null };
const toCron = (r: CronRow) => CronRun.parse({ cron: r.cron, lastRunAt: r.last_run_at, lastOkAt: r.last_ok_at, lastError: r.last_error });

/**
 * Error log and cron heartbeat for callers that cannot read Workers Logs
 * (device and service tokens). Mount at /v1/errors, after requireAuth.
 */
export const errorRoutes = new Hono<PlatformEnv>()
  .get("/", async (c) => {
    requireKind(c.get("auth").kind, ["device", "service"]);
    const q = parse(ErrorListQuery, c.req.query());
    const since = new Date(Date.now() - q.sinceMinutes * 60_000).toISOString();
    const db = c.env.DB;
    const [errors, crons] = await db.batch([
      db
        .prepare(`SELECT * FROM error_log WHERE at >= ?${q.source ? " AND source = ?" : ""} ORDER BY at DESC, id DESC LIMIT ?`)
        .bind(...(q.source ? [since, q.source, q.limit] : [since, q.limit])),
      db.prepare("SELECT * FROM cron_runs ORDER BY cron ASC"),
    ]);
    return c.json({
      errors: (errors!.results as ErrorRow[]).map(toEntry),
      crons: (crons!.results as CronRow[]).map(toCron),
    } satisfies ErrorListResponse);
  })
  /** The app's own JS errors; stored with source `app`, message/stack/detail cut to size. */
  .post("/", async (c) => {
    requireKind(c.get("auth").kind, ["device", "service"]);
    const { errors } = parse(ErrorReportRequest, await readJson(c.req));
    const requestId = c.get("requestId");
    await c.env.DB.batch(
      errors.map((e) =>
        errorStatement(c.env.DB, c.env, {
          source: "app",
          message: e.message,
          stack: e.stack,
          at: normaliseIso(e.at),
          requestId,
          detail: e.detail,
        }),
      ),
    );
    return c.json({ accepted: errors.length } satisfies ErrorReportResponse, 202);
  });
