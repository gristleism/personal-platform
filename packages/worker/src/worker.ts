import type { ClaimResponse, Job, JobProgress } from "@platform/contracts";

/**
 * The job loop of an app's worker process: long-poll `POST /v1/worker/jobs/claim`,
 * run the handler of the job's type with a heartbeat every 30 s, check the
 * output against the type's schema, then complete or fail the job. The API is
 * `createJobRoutes` from `@platform/api`, mounted at `/v1/worker/jobs`.
 */

export interface Logger {
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
}

/** One JSON line per event: stdout for info, stderr for warnings and errors. */
export const jsonLogger: Logger = {
  info: (msg, fields) => console.log(JSON.stringify({ at: new Date().toISOString(), level: "info", msg, ...fields })),
  warn: (msg, fields) => console.error(JSON.stringify({ at: new Date().toISOString(), level: "warn", msg, ...fields })),
  error: (msg, fields) => console.error(JSON.stringify({ at: new Date().toISOString(), level: "error", msg, ...fields })),
};

export interface JobContext {
  /** Aborted when the job is cancelled, its lease is lost, or the worker stops. Pass it on (e.g. to runClaude). */
  signal: AbortSignal;
  /** Records progress and sends it with a heartbeat right away. */
  progress(step: string, pct?: number, etaSeconds?: number): void;
  log: Logger;
}

export type JobHandler = (job: Job, ctx: JobContext) => Promise<unknown>;

/** What an output schema needs: a zod schema (3 or 4) fits. */
export interface OutputSchema {
  safeParse(value: unknown):
    | { success: true; data: unknown }
    | { success: false; error: { message: string; issues?: readonly { path: readonly PropertyKey[]; message: string }[] } };
}

/** Throw it from a handler to fail the job without a retry (any other error retries while attempts are left). */
export class JobError extends Error {
  constructor(
    message: string,
    readonly options: { retry?: boolean } = {},
  ) {
    super(message);
    this.name = "JobError";
  }
}

export interface WorkerOptions {
  /** The app's API, e.g. `https://health-api.example.workers.dev`. */
  apiUrl: string;
  /** A `worker` (or `service`) token of the app. */
  token: string;
  /** Names this process in the jobs it claims, e.g. `mac-mini-1`. */
  workerId: string;
  /** Types to claim. Default: the keys of `handlers`. */
  types?: string[];
  handlers: Record<string, JobHandler>;
  /** Output schema per type, checked before `complete` (a failure fails the job without a retry). */
  outputSchemas?: Record<string, OutputSchema>;
  /** Jobs run at the same time. Default 1. */
  concurrency?: number;
  log?: Logger;
  /** Long-poll length of a claim, seconds (max 25). Default 20. */
  waitSeconds?: number;
  /** Heartbeat interval while a handler runs. Default 30 000 ms (the API's lease is 120 s). */
  heartbeatMs?: number;
  /** Backoff after a failed request: doubles from `initialMs` to `maxMs`. Default 1 s to 60 s. */
  backoff?: { initialMs?: number; maxMs?: number };
  /** After a stop, how long running jobs may finish before they are aborted and put back in the queue. Default 10 000 ms. */
  stopGraceMs?: number;
  /** Injected in tests. */
  fetch?: typeof fetch;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface Worker {
  /** Runs until `signal` aborts (default: SIGTERM or SIGINT), then lets running jobs finish (`stopGraceMs`). */
  run(signal?: AbortSignal): Promise<void>;
  /** Claims and runs at most one job (no long poll). True when it ran one. */
  runOnce(): Promise<boolean>;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
    path: string,
  ) {
    super(`HTTP ${status} from ${path}: ${JSON.stringify(body).slice(0, 300)}`);
    this.name = "HttpError";
  }
}

const ERROR_MAX = 4000;
const cut = (s: string) => (s.length > ERROR_MAX ? `${s.slice(0, ERROR_MAX - 1)}…` : s);

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** `path: message; ...` of a failed safeParse. */
export function describeIssues(error: { message: string; issues?: readonly { path: readonly PropertyKey[]; message: string }[] }): string {
  if (!error.issues?.length) return error.message;
  return error.issues.map((i) => `${i.path.map(String).join(".") || "(root)"}: ${i.message}`).join("; ");
}

/** Resolves after `ms`, or at once when `signal` aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/** An AbortSignal that aborts on the first of `signals` (default SIGTERM, SIGINT). */
export function stopSignal(signals: NodeJS.Signals[] = ["SIGTERM", "SIGINT"]): AbortSignal {
  const ac = new AbortController();
  const stop = (sig: NodeJS.Signals) => {
    for (const s of signals) process.off(s, stop);
    ac.abort(new Error(`received ${sig}`));
  };
  for (const s of signals) process.once(s, stop);
  return ac.signal;
}

export function createWorker(options: WorkerOptions): Worker {
  const {
    apiUrl,
    token,
    workerId,
    handlers,
    outputSchemas = {},
    concurrency = 1,
    log = jsonLogger,
    waitSeconds = 20,
    heartbeatMs = 30_000,
    stopGraceMs = 10_000,
  } = options;
  const types = options.types ?? Object.keys(handlers);
  const doFetch = options.fetch ?? fetch;
  const wait = options.sleep ?? sleep;
  const initialBackoff = options.backoff?.initialMs ?? 1000;
  const maxBackoff = options.backoff?.maxMs ?? 60_000;
  const base = apiUrl.replace(/\/+$/, "");
  if (types.length === 0) throw new Error("createWorker: no job types");
  for (const t of types) if (!handlers[t]) throw new Error(`createWorker: no handler for job type ${t}`);

  async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    const res = await doFetch(`${base}/v1/worker/jobs${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      // keep the text
    }
    if (!res.ok) throw new HttpError(res.status, parsed, path);
    return parsed as T;
  }

  /** complete/fail must arrive: network errors and 5xx are retried (5 tries), 4xx are not. */
  async function report(path: string, body: unknown): Promise<unknown> {
    let delay = initialBackoff;
    for (let attempt = 1; ; attempt++) {
      try {
        return await post(path, body);
      } catch (err) {
        const retriable = !(err instanceof HttpError) || err.status >= 500;
        if (!retriable || attempt >= 5) throw err;
        log.warn("report_retry", { path, attempt, error: errorMessage(err) });
        await wait(delay);
        delay = Math.min(delay * 2, maxBackoff);
      }
    }
  }

  async function fail(job: Job, error: string, retry: boolean) {
    try {
      await report(`/${job.id}/fail`, { workerId, error: cut(error), retry });
      log.warn("job_failed", { id: job.id, type: job.type, attempt: job.attempts, retry, error: cut(error).slice(0, 500) });
    } catch (err) {
      log.error("job_fail_report_failed", { id: job.id, error: errorMessage(err) });
    }
  }

  async function execute(job: Job, stopping: AbortSignal): Promise<void> {
    const handler = handlers[job.type];
    const started = Date.now();
    log.info("job_started", { id: job.id, type: job.type, attempt: job.attempts });
    if (!handler) return fail(job, `no handler for job type ${job.type}`, false);

    const ac = new AbortController();
    let lost: string | null = null;
    let latest: JobProgress | undefined;
    let beating = false;
    const beat = async () => {
      if (beating || ac.signal.aborted) return;
      beating = true;
      try {
        await post(`/${job.id}/heartbeat`, { workerId, progress: latest });
      } catch (err) {
        if (err instanceof HttpError && (err.status === 404 || err.status === 409)) {
          const body = err.body as { error?: string; status?: string } | null;
          lost = body?.status === "cancelled" ? "cancelled" : (body?.error ?? `http_${err.status}`);
          log.warn("job_lost", { id: job.id, reason: lost });
          ac.abort(new Error(`job ${lost}`));
        } else {
          log.warn("heartbeat_failed", { id: job.id, error: errorMessage(err) });
        }
      } finally {
        beating = false;
      }
    };
    const timer = setInterval(() => void beat(), heartbeatMs);
    let graceTimer: ReturnType<typeof setTimeout> | undefined;
    const onStop = () => {
      graceTimer = setTimeout(() => ac.abort(new Error("worker stopped")), stopGraceMs);
    };
    if (stopping.aborted) onStop();
    else stopping.addEventListener("abort", onStop, { once: true });

    const ctx: JobContext = {
      signal: ac.signal,
      log,
      progress(step, pct, etaSeconds) {
        latest = { step: step.slice(0, 200) };
        if (pct !== undefined) latest.pct = Math.max(0, Math.min(100, pct));
        if (etaSeconds !== undefined) latest.etaSeconds = Math.max(0, Math.round(etaSeconds));
        void beat();
      },
    };

    let outcome: { ok: true; output: unknown } | { ok: false; error: unknown };
    try {
      // Rejects when the signal aborts too, so a handler that ignores it cannot hold the slot after a stop.
      const output = await Promise.race([
        handler(job, ctx),
        new Promise<never>((_, reject) => {
          const onAbort = () => reject(ac.signal.reason instanceof Error ? ac.signal.reason : new Error("aborted"));
          if (ac.signal.aborted) onAbort();
          else ac.signal.addEventListener("abort", onAbort, { once: true });
        }),
      ]);
      outcome = { ok: true, output };
    } catch (error) {
      outcome = { ok: false, error };
    } finally {
      clearInterval(timer);
      clearTimeout(graceTimer);
      stopping.removeEventListener("abort", onStop);
    }
    const ms = Date.now() - started;

    if (lost) return log.warn("job_dropped", { id: job.id, reason: lost, ms });
    if (!outcome.ok) {
      const err = outcome.error;
      const retry = err instanceof JobError ? err.options.retry === true : true;
      return fail(job, errorMessage(err), retry);
    }

    let output: unknown = outcome.output === undefined ? null : outcome.output;
    const schema = outputSchemas[job.type];
    if (schema) {
      const checked = schema.safeParse(output);
      if (!checked.success) return fail(job, `invalid output: ${describeIssues(checked.error)}`, false);
      output = checked.data;
    }
    try {
      await report(`/${job.id}/complete`, { workerId, output });
      log.info("job_done", { id: job.id, type: job.type, ms });
    } catch (err) {
      if (err instanceof HttpError && err.status === 422) return fail(job, `output rejected by the API: ${JSON.stringify(err.body)}`, false);
      log.error("job_complete_failed", { id: job.id, error: errorMessage(err) });
    }
  }

  async function claim(wait_: number, signal?: AbortSignal): Promise<Job | null> {
    const res = await post<ClaimResponse>("/claim", { types, workerId, waitSeconds: wait_ }, signal);
    return res.job;
  }

  async function slot(n: number, stopping: AbortSignal) {
    let delay = initialBackoff;
    while (!stopping.aborted) {
      let job: Job | null;
      try {
        job = await claim(waitSeconds, stopping);
        delay = initialBackoff;
      } catch (err) {
        if (stopping.aborted) break;
        log.warn("claim_failed", { slot: n, error: errorMessage(err), retryInMs: delay });
        await wait(delay, stopping);
        delay = Math.min(delay * 2, maxBackoff);
        continue;
      }
      if (job) await execute(job, stopping);
    }
  }

  return {
    async run(signal) {
      const stopping = signal ?? stopSignal();
      log.info("worker_started", { workerId, types, concurrency, apiUrl: base });
      await Promise.all(Array.from({ length: Math.max(1, concurrency) }, (_, i) => slot(i, stopping)));
      log.info("worker_stopped", { workerId });
    },
    async runOnce() {
      const job = await claim(0);
      if (!job) return false;
      await execute(job, new AbortController().signal);
      return true;
    },
  };
}
