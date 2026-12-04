import { z } from "zod";

/**
 * Background jobs (`/v1/jobs` for the app, `/v1/worker/jobs` for the worker).
 * The app's API enqueues jobs in D1; the app's own worker process (on the Mac
 * mini, `@platform/worker`) claims them with a `worker` token, reports progress
 * with heartbeats and completes or fails them. Job types, inputs and outputs
 * belong to each app: here they are only strings and JSON.
 */

/** Token kind of a job worker (`<prefix>_wkr_...`): `/v1/worker/jobs/*` and `GET /v1/me` only. */
export const WORKER_TOKEN_KIND = "worker";
/** The code a worker token carries: `<prefix>_wkr_...`. */
export const WORKER_TOKEN_CODE = "wkr";

/** Longest long poll of `POST /v1/worker/jobs/claim`, in seconds. */
export const CLAIM_WAIT_MAX_SECONDS = 25;
/** Sizes: longer is rejected (400). */
export const JOB_TYPE_MAX = 64;
export const JOB_ERROR_MAX = 4096;

export const JobStatus = z.enum(["queued", "running", "done", "failed", "cancelled"]);
export type JobStatus = z.infer<typeof JobStatus>;

export const JobType = z
  .string()
  .min(1)
  .max(JOB_TYPE_MAX)
  .regex(/^[a-z0-9][a-z0-9._:-]*$/, "lower-case letters, digits and . _ : -");

export const JobProgress = z.object({
  step: z.string().min(1).max(200),
  pct: z.number().min(0).max(100).optional(),
  etaSeconds: z.number().int().min(0).optional(),
});
export type JobProgress = z.infer<typeof JobProgress>;

export const Job = z.object({
  id: z.string(),
  type: z.string(),
  status: JobStatus,
  input: z.unknown(),
  output: z.unknown().nullable(),
  error: z.string().nullable(),
  priority: z.number().int(),
  attempts: z.number().int(),
  maxAttempts: z.number().int(),
  dedupeKey: z.string().nullable(),
  /** The worker that claimed it last (null until claimed, and again after a retry puts it back in the queue). */
  workerId: z.string().nullable(),
  leaseUntil: z.string().nullable(),
  progress: JobProgress.nullable(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});
export type Job = z.infer<typeof Job>;

export const EnqueueJobRequest = z.object({
  type: JobType,
  /** Any JSON; the app validates it (`validateInput`). */
  input: z.unknown().optional(),
  /** Higher runs first; ties run oldest first. */
  priority: z.number().int().min(-1000).max(1000).optional(),
  /** While a job with this key is queued or running, enqueueing it again returns that job (200, not 201). */
  dedupeKey: z.string().min(1).max(200).optional(),
  maxAttempts: z.number().int().min(1).max(20).optional(),
});
export type EnqueueJobRequest = z.infer<typeof EnqueueJobRequest>;

export const JobListQuery = z.object({
  status: JobStatus.optional(),
  type: JobType.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type JobListQuery = z.infer<typeof JobListQuery>;

export const JobListResponse = z.object({ jobs: z.array(Job) });
export type JobListResponse = z.infer<typeof JobListResponse>;

export const ClaimRequest = z.object({
  types: z.array(JobType).min(1).max(50),
  workerId: z.string().min(1).max(100),
  /** Long poll: wait up to this long for a job before answering `{job: null}`. */
  waitSeconds: z.number().min(0).max(CLAIM_WAIT_MAX_SECONDS).optional(),
});
export type ClaimRequest = z.infer<typeof ClaimRequest>;

export const ClaimResponse = z.object({ job: Job.nullable() });
export type ClaimResponse = z.infer<typeof ClaimResponse>;

/** `workerId` (optional on the next three): when given, the job must still be claimed by that worker (409 `lease_lost`). */
const WorkerRef = z.object({ workerId: z.string().min(1).max(100).optional() });

export const HeartbeatRequest = WorkerRef.extend({ progress: JobProgress.optional() });
export type HeartbeatRequest = z.infer<typeof HeartbeatRequest>;

export const CompleteRequest = WorkerRef.extend({ output: z.unknown() });
export type CompleteRequest = z.infer<typeof CompleteRequest>;

export const FailRequest = WorkerRef.extend({
  error: z.string().min(1).max(JOB_ERROR_MAX),
  /** true: back to the queue while attempts < maxAttempts. Default false. */
  retry: z.boolean().optional(),
});
export type FailRequest = z.infer<typeof FailRequest>;
