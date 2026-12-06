import { type Context, Hono, type MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  CLAIM_WAIT_MAX_SECONDS,
  ClaimRequest,
  CompleteRequest,
  EnqueueJobRequest,
  FailRequest,
  HeartbeatRequest,
  JOB_ERROR_MAX,
  Job,
  JobListQuery,
  JobProgress,
  WORKER_TOKEN_KIND,
  type JobStatus,
} from "@platform/contracts";
import { forbidden, restrictTokenKind } from "./auth";
import type { PlatformEnv } from "./env";
import { actorFromAuth, type EventLog } from "./events";
import { truncate } from "./errors";
import { fileResponse } from "./files";
import { nowIso, parse, readJson } from "./lib";

/**
 * Background jobs in D1 (`jobs`, migration 0006_jobs.sql). The app's routes
 * enqueue, list and cancel; its worker (`@platform/worker`) claims with a lease,
 * heartbeats, and completes or fails. Job types and their input/output shapes
 * are the app's: pass `jobTypes`, `validateInput` and `validateOutput`.
 */

export const DEFAULT_LEASE_SECONDS = 120;
export const DEFAULT_MAX_ATTEMPTS = 3;

/** What a validation hook returns: zod's `safeParse` result fits. */
export type JobValidation =
  | { success: true; data?: unknown }
  | { success: false; error: { issues?: { path: (string | number)[]; message: string }[]; message?: string } | string };

export type JobValidator<K extends string> = (type: K, value: unknown) => JobValidation | Promise<JobValidation>;

export interface JobRoutesOptions<K extends string = string> {
  /** The job types the app has. Enqueueing another type is a 400; claims only see these. Default: any type. */
  jobTypes?: readonly K[];
  /** Seconds a claim (and each heartbeat) holds a job. Default 120. */
  leaseSeconds?: number;
  /** Token kinds allowed on the worker routes. Default `["worker", "service"]`. */
  workerKinds?: readonly string[];
  /** Checks an enqueued job's input (400 `invalid_input`). `data`, when returned, is stored instead. */
  validateInput?: JobValidator<K>;
  /** Checks a completed job's output (422 `invalid_output`). `data`, when returned, is stored instead. */
  validateOutput?: JobValidator<K>;
  /** Re-check interval of a long-polling claim. Default 1000 ms. */
  pollIntervalMs?: number;
  /**
   * The app's event log: enqueue, claim, complete, fail and cancel are
   * recorded (`job.enqueued`, `job.claimed`, ...) right after the change, with
   * the worker as the actor. A failed event write is logged, never an error.
   */
  events?: EventLog;
  /**
   * A job's files: the worker holding a running job may read the files it
   * names with `GET /v1/worker/jobs/:id/files/:fileId` (`?workerId=`), nothing
   * else. `of` lists a job's file ids; default `input.files` when it is an
   * array of strings (`JobFilesInput`). Unset: that route answers 404.
   */
  files?: {
    bucket: (env: PlatformEnv["Bindings"]) => R2Bucket | undefined;
    /** Key prefix, as in `createFileRoutes`. Default `files/`. */
    prefix?: string;
    of?: (job: Job) => readonly string[];
  };
}

/** `input.files` when it is an array of strings, else none. */
export function jobFileIds(job: Job): string[] {
  const files = (job.input as { files?: unknown } | null)?.files;
  return Array.isArray(files) ? files.filter((f): f is string => typeof f === "string") : [];
}

type JobRow = {
  id: string;
  type: string;
  status: JobStatus;
  input: string;
  output: string | null;
  error: string | null;
  priority: number;
  attempts: number;
  max_attempts: number;
  dedupe_key: string | null;
  worker_id: string | null;
  lease_until: string | null;
  progress: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
};

const parseJson = (s: string | null): unknown => (s === null ? null : JSON.parse(s));

export function jobFromRow(r: JobRow): Job {
  return {
    id: r.id,
    type: r.type,
    status: r.status,
    input: parseJson(r.input),
    output: parseJson(r.output),
    error: r.error,
    priority: r.priority,
    attempts: r.attempts,
    maxAttempts: r.max_attempts,
    dedupeKey: r.dedupe_key,
    workerId: r.worker_id,
    leaseUntil: r.lease_until,
    progress: r.progress === null ? null : (parseJson(r.progress) as JobProgress),
    createdAt: r.created_at,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
  };
}

const ACTIVE = "status IN ('queued', 'running')";
const SELECT_JOB = "SELECT * FROM jobs WHERE id = ?";

const jsonError = (status: 400 | 404 | 409 | 422, body: Record<string, unknown>) =>
  new HTTPException(status, { res: Response.json(body, { status }) });
const notFound = () => jsonError(404, { error: "not_found" });

function validationIssues(error: Extract<JobValidation, { success: false }>["error"]) {
  if (typeof error === "string") return [{ path: "", message: error }];
  if (error.issues?.length) return error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
  return [{ path: "", message: error.message ?? "invalid" }];
}

async function getJob(db: D1Database, id: string): Promise<Job | null> {
  const row = await db.prepare(SELECT_JOB).bind(id).first<JobRow>();
  return row ? jobFromRow(row) : null;
}

/**
 * Inserts a queued job, for app code (a cron, another route). With a
 * `dedupeKey` that a queued or running job already has, nothing is inserted and
 * that job is returned with `created: false`. Validate the input first: this
 * stores what it is given.
 */
export async function enqueueJob(db: D1Database, req: EnqueueJobRequest): Promise<{ job: Job; created: boolean }> {
  const body = EnqueueJobRequest.parse(req);
  const id = crypto.randomUUID();
  const inputJson = JSON.stringify(body.input ?? null);
  for (let i = 0; i < 3; i++) {
    const res = await db
      .prepare(
        `INSERT OR IGNORE INTO jobs (id, type, status, input, priority, attempts, max_attempts, dedupe_key, created_at)
         VALUES (?, ?, 'queued', ?, ?, 0, ?, ?, ?)`,
      )
      .bind(id, body.type, inputJson, body.priority ?? 0, body.maxAttempts ?? DEFAULT_MAX_ATTEMPTS, body.dedupeKey ?? null, nowIso())
      .run();
    if (res.meta.changes) return { job: (await getJob(db, id))!, created: true };
    if (!body.dedupeKey) throw new Error("job insert wrote no row");
    const existing = await db
      .prepare(`SELECT * FROM jobs WHERE dedupe_key = ? AND ${ACTIVE}`)
      .bind(body.dedupeKey)
      .first<JobRow>();
    if (existing) return { job: jobFromRow(existing), created: false };
    // The holder finished between the insert and the select: try again.
  }
  throw new Error("job enqueue kept conflicting on its dedupe key");
}

/**
 * Claims one job of `types` for `workerId`: the highest priority, oldest
 * queued job, or a running job whose lease has passed. A job with an expired
 * lease and no attempts left is failed instead (`lease expired after N
 * attempts`). One D1 batch, so two workers never get the same job. Null when
 * there is none.
 */
export async function claimJob(
  db: D1Database,
  opts: { types: readonly string[]; workerId: string; leaseSeconds?: number; now?: Date },
): Promise<Job | null> {
  if (opts.types.length === 0) return null;
  const now = (opts.now ?? new Date()).toISOString();
  const lease = new Date(Date.parse(now) + (opts.leaseSeconds ?? DEFAULT_LEASE_SECONDS) * 1000).toISOString();
  const inTypes = `type IN (${opts.types.map(() => "?").join(", ")})`;
  const exhausted = db
    .prepare(
      `UPDATE jobs SET status = 'failed', finished_at = ?, lease_until = NULL,
         error = 'lease expired after ' || attempts || ' attempts'
       WHERE status = 'running' AND lease_until < ? AND attempts >= max_attempts AND ${inTypes}`,
    )
    .bind(now, now, ...opts.types);
  const claimable = `(status = 'queued' OR (status = 'running' AND lease_until < ?)) AND ${inTypes}`;
  const claim = db
    .prepare(
      `UPDATE jobs SET status = 'running', worker_id = ?, lease_until = ?, attempts = attempts + 1,
         started_at = ?, progress = NULL
       WHERE id = (SELECT id FROM jobs WHERE ${claimable} ORDER BY priority DESC, created_at, rowid LIMIT 1)
         AND ${claimable}
       RETURNING *`,
    )
    .bind(opts.workerId, lease, now, now, ...opts.types, now, ...opts.types);
  const [, claimed] = await db.batch<JobRow>([exhausted, claim]);
  const row = claimed?.results[0];
  return row ? jobFromRow(row) : null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface JobRoutes {
  /** Owner/app side; mount at `/v1/jobs` after `requireAuth`. */
  jobRoutes: Hono<PlatformEnv>;
  /** The worker's side; mount at `/v1/worker/jobs` after `requireAuth`. */
  workerRoutes: Hono<PlatformEnv>;
}

/**
 * `jobRoutes` (`/v1/jobs`): POST / enqueue (201, or 200 with the existing job
 * for a live dedupe key), GET / list (`?status=&type=&limit=`), GET /:id, POST
 * /:id/cancel. `workerRoutes` (`/v1/worker/jobs`): POST /claim (long poll up to
 * `waitSeconds`, max 25), POST /:id/heartbeat, POST /:id/complete, POST /:id/fail.
 */
export function createJobRoutes<K extends string = string>(options: JobRoutesOptions<K> = {}): JobRoutes {
  const {
    jobTypes,
    leaseSeconds = DEFAULT_LEASE_SECONDS,
    workerKinds = [WORKER_TOKEN_KIND, "service"],
    validateInput,
    validateOutput,
    pollIntervalMs = 1000,
    events,
  } = options;

  type Ctx = Context<PlatformEnv>;
  const note = async (c: Ctx, job: Job, type: string, payload: Record<string, unknown>, workerId?: string) => {
    if (!events) return;
    const actor = workerId ? { kind: "agent" as const, id: `worker:${workerId}`, via: "worker" as const } : actorFromAuth(c.get("auth"));
    try {
      await events
        .statement(c.env.DB, c.env, actor, { type, entity: { type: "job", id: job.id }, payload: { jobType: job.type, ...payload } }, { correlation: c.get("requestId") })
        .run();
    } catch (e) {
      console.error(JSON.stringify({ msg: "job_event_failed", type, jobId: job.id, error: e instanceof Error ? e.message : String(e) }));
    }
  };
  const known = jobTypes ? new Set<string>(jobTypes) : null;

  const assertType = (type: string) => {
    if (known && !known.has(type)) {
      throw jsonError(400, { error: "invalid_request", issues: [{ path: "type", message: `unknown job type ${type}` }] });
    }
  };

  const jobRoutes = new Hono<PlatformEnv>()
    .post("/", async (c) => {
      const body = parse(EnqueueJobRequest, await readJson(c.req));
      assertType(body.type);
      let input = body.input ?? null;
      if (validateInput) {
        const v = await validateInput(body.type as K, input);
        if (!v.success) throw jsonError(400, { error: "invalid_input", issues: validationIssues(v.error) });
        if (v.data !== undefined) input = v.data;
      }
      const { job, created } = await enqueueJob(c.env.DB, { ...body, input });
      if (created) await note(c, job, "job.enqueued", { priority: job.priority });
      return c.json(job, created ? 201 : 200);
    })
    .get("/", async (c) => {
      const q = parse(JobListQuery, c.req.query());
      const where: string[] = [];
      const binds: unknown[] = [];
      if (q.status) {
        where.push("status = ?");
        binds.push(q.status);
      }
      if (q.type) {
        where.push("type = ?");
        binds.push(q.type);
      }
      const { results } = await c.env.DB.prepare(
        `SELECT * FROM jobs ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
        .bind(...binds, q.limit)
        .all<JobRow>();
      return c.json({ jobs: results.map(jobFromRow) });
    })
    .get("/:id", async (c) => {
      const job = await getJob(c.env.DB, c.req.param("id"));
      if (!job) throw notFound();
      return c.json(job);
    })
    .post("/:id/cancel", async (c) => {
      const id = c.req.param("id");
      const row = await c.env.DB.prepare(
        `UPDATE jobs SET status = 'cancelled', finished_at = ?, lease_until = NULL WHERE id = ? AND ${ACTIVE} RETURNING *`,
      )
        .bind(nowIso(), id)
        .first<JobRow>();
      if (row) {
        const cancelled = jobFromRow(row);
        await note(c, cancelled, "job.cancelled", {});
        return c.json(cancelled);
      }
      const job = await getJob(c.env.DB, id);
      if (!job) throw notFound();
      if (job.status === "cancelled") return c.json(job);
      throw jsonError(409, { error: "job_finished", status: job.status });
    });

  /** The running job `id` still claimed by `workerId` (when given), else 404 / 409. */
  async function heldJob(db: D1Database, id: string, workerId: string | undefined, requireLease: boolean): Promise<Job> {
    const job = await getJob(db, id);
    if (!job) throw notFound();
    if (job.status !== "running") throw jsonError(409, { error: "job_not_running", status: job.status });
    const expired = requireLease && job.leaseUntil !== null && job.leaseUntil < nowIso();
    if ((workerId !== undefined && job.workerId !== workerId) || expired) {
      throw jsonError(409, { error: "lease_lost", status: job.status });
    }
    return job;
  }

  /** Runs an UPDATE guarded by the claim it was checked against; a lost race is a 409. */
  async function guardedUpdate(db: D1Database, job: Job, set: string, binds: unknown[]): Promise<Job> {
    const row = await db
      .prepare(
        `UPDATE jobs SET ${set} WHERE id = ? AND status = 'running' AND attempts = ? AND worker_id IS ? RETURNING *`,
      )
      .bind(...binds, job.id, job.attempts, job.workerId)
      .first<JobRow>();
    if (!row) throw jsonError(409, { error: "lease_lost" });
    return jobFromRow(row);
  }

  const workerRoutes = new Hono<PlatformEnv>()
    .use("*", async (c, next) => {
      if (!workerKinds.includes(c.get("auth").kind)) throw forbidden();
      return next();
    })
    .post("/claim", async (c) => {
      const body = parse(ClaimRequest, await readJson(c.req));
      const types = known ? body.types.filter((t) => known.has(t)) : body.types;
      if (types.length === 0) return c.json({ job: null });
      const deadline = Date.now() + Math.min(body.waitSeconds ?? 0, CLAIM_WAIT_MAX_SECONDS) * 1000;
      for (;;) {
        const job = await claimJob(c.env.DB, { types, workerId: body.workerId, leaseSeconds });
        if (job) await note(c, job, "job.claimed", { attempt: job.attempts }, body.workerId);
        if (job || Date.now() + pollIntervalMs > deadline) return c.json({ job });
        await sleep(pollIntervalMs);
      }
    })
    .get("/:id/files/:fileId", async (c) => {
      const files = options.files;
      const bucket = files?.bucket(c.env);
      if (!files || !bucket) throw notFound();
      const job = await heldJob(c.env.DB, c.req.param("id"), c.req.query("workerId") || undefined, true);
      const fileId = c.req.param("fileId");
      if (!(files.of ?? jobFileIds)(job).includes(fileId)) throw notFound();
      return fileResponse(bucket, fileId, undefined, files.prefix);
    })
    .post("/:id/heartbeat", async (c) => {
      const body = parse(HeartbeatRequest, await readJson(c.req));
      const job = await heldJob(c.env.DB, c.req.param("id"), body.workerId, true);
      const lease = new Date(Date.now() + leaseSeconds * 1000).toISOString();
      const progress = body.progress === undefined ? (job.progress ? JSON.stringify(job.progress) : null) : JSON.stringify(body.progress);
      return c.json(await guardedUpdate(c.env.DB, job, "lease_until = ?, progress = ?", [lease, progress]));
    })
    .post("/:id/complete", async (c) => {
      const body = parse(CompleteRequest, await readJson(c.req));
      const job = await heldJob(c.env.DB, c.req.param("id"), body.workerId, false);
      let output = body.output ?? null;
      if (validateOutput) {
        const v = await validateOutput(job.type as K, output);
        if (!v.success) throw jsonError(422, { error: "invalid_output", issues: validationIssues(v.error) });
        if (v.data !== undefined) output = v.data;
      }
      const done = await guardedUpdate(c.env.DB, job, "status = 'done', output = ?, finished_at = ?, lease_until = NULL", [
        JSON.stringify(output),
        nowIso(),
      ]);
      await note(c, done, "job.completed", { attempt: done.attempts }, body.workerId ?? job.workerId ?? undefined);
      return c.json(done);
    })
    .post("/:id/fail", async (c) => {
      const body = parse(FailRequest, await readJson(c.req));
      const job = await heldJob(c.env.DB, c.req.param("id"), body.workerId, false);
      const error = truncate(body.error, JOB_ERROR_MAX);
      const retry = body.retry === true && job.attempts < job.maxAttempts;
      const updated = retry
        ? await guardedUpdate(c.env.DB, job, "status = 'queued', error = ?, worker_id = NULL, lease_until = NULL, progress = NULL", [error])
        : await guardedUpdate(c.env.DB, job, "status = 'failed', error = ?, finished_at = ?, lease_until = NULL", [error, nowIso()]);
      await note(c, updated, "job.failed", { attempt: job.attempts, retry, error: truncate(body.error, 500) }, body.workerId ?? job.workerId ?? undefined);
      return c.json(updated);
    });

  return { jobRoutes, workerRoutes };
}

/**
 * Limits `worker` tokens to the worker routes and `GET /v1/me` (403
 * otherwise). Mount right after `requireAuth`, next to `widgetTokenRestriction()`.
 */
export function workerTokenRestriction(options: { basePath?: string } = {}): MiddlewareHandler<PlatformEnv> {
  const base = (options.basePath ?? "/v1/worker/jobs").replace(/\/+$/, "");
  return restrictTokenKind({ kind: WORKER_TOKEN_KIND, allowPrefixes: [`${base}/`], allowed: [["GET", /^\/v1\/me$/]] });
}
