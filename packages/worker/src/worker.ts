import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ClaimResponse, Job, JobProgress } from "@platform/contracts";
import { addSecret, jsonLogger, type Logger } from "./log";
import { runSelfUpdate, type SelfUpdateOptions, type SelfUpdateResult } from "./selfUpdate";
import { checkDataDir, type StorageStatus } from "./storage";

/**
 * The job loop of an app's worker process: long-poll `POST /v1/worker/jobs/claim`,
 * run the handler of the job's type with a heartbeat every 30 s, check the
 * output against the type's schema, then complete or fail the job. The API is
 * `createJobRoutes` from `@platform/api`, mounted at `/v1/worker/jobs`.
 */

export interface JobContext {
  /** Aborted when the job is cancelled, its lease is lost, or the worker stops. Pass it on (e.g. to runClaude). */
  signal: AbortSignal;
  /** Records progress and sends it with a heartbeat right away. */
  progress(step: string, pct?: number, etaSeconds?: number): void;
  /**
   * Saves one of the job's files (`input.files`, served by `createJobRoutes({files})`) to `dest`
   * (folders are created). Returns its path, type and size; an HttpError when the API refuses.
   */
  download(fileId: string, dest: string): Promise<{ path: string; contentType: string; size: number }>;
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
  /**
   * The jobs' data folder. When set, it is checked before every claim (`checkDataDir`): while it cannot be
   * used (an external drive is not mounted, the folder is not writable) nothing is claimed and the check
   * repeats every `dataDirRecheckMs`. The folder is never created on an unmounted `/Volumes/<drive>`.
   */
  dataDir?: string;
  /** Default 60 000 ms. */
  dataDirRecheckMs?: number;
  /**
   * Self-update while idle (`runSelfUpdate`, every `everyMs`, default 10 min): when new code is in place
   * the worker stops like on SIGTERM and `run()` resolves "updated"; exit the process then, and launchd's
   * KeepAlive starts the new code.
   */
  selfUpdate?: SelfUpdateOptions;
  /** Injected in tests. */
  fetch?: typeof fetch;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  checkDataDir?: (dir: string) => StorageStatus;
  runSelfUpdate?: (o: SelfUpdateOptions) => Promise<SelfUpdateResult>;
}

export interface Worker {
  /**
   * Runs until `signal` aborts (default: SIGTERM or SIGINT) or a self-update put new code in place, then
   * lets running jobs finish (`stopGraceMs`). Resolves "updated" after a self-update, else "stopped".
   */
  run(signal?: AbortSignal): Promise<"stopped" | "updated">;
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
  const dataDirCheck = options.checkDataDir ?? checkDataDir;
  const recheckMs = options.dataDirRecheckMs ?? 60_000;
  const update = options.runSelfUpdate ?? runSelfUpdate;
  let running = 0;
  addSecret(token);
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
    running++;
    try {
      await executeJob(job, stopping);
    } finally {
      running--;
    }
  }

  async function executeJob(job: Job, stopping: AbortSignal): Promise<void> {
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
      async download(fileId, dest) {
        const p = `/${job.id}/files/${encodeURIComponent(fileId)}?workerId=${encodeURIComponent(workerId)}`;
        const res = await doFetch(`${base}/v1/worker/jobs${p}`, { headers: { Authorization: `Bearer ${token}` }, signal: ac.signal });
        if (!res.ok) {
          const text = await res.text();
          let body: unknown = text;
          try {
            body = JSON.parse(text);
          } catch {
            // keep the text
          }
          throw new HttpError(res.status, body, p);
        }
        const bytes = new Uint8Array(await res.arrayBuffer());
        await mkdir(path.dirname(dest), { recursive: true });
        await writeFile(dest, bytes);
        return { path: dest, contentType: res.headers.get("content-type") ?? "application/octet-stream", size: bytes.byteLength };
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

  /** Whether the data folder can be used now; logs each change of state once. */
  let dataDirReason: string | null = null;
  function dataDirReady(): boolean {
    if (!options.dataDir) return true;
    const status = dataDirCheck(options.dataDir);
    if (status.available) {
      if (dataDirReason !== null) log.info("data_dir_available", { dataDir: options.dataDir });
      dataDirReason = null;
      return true;
    }
    const reason = status.reason ?? "unavailable";
    if (reason !== dataDirReason) log.warn("data_dir_unavailable", { dataDir: options.dataDir, reason, recheckMs });
    dataDirReason = reason;
    return false;
  }

  async function slot(n: number, stopping: AbortSignal) {
    let delay = initialBackoff;
    while (!stopping.aborted) {
      if (!dataDirReady()) {
        await wait(recheckMs, stopping);
        continue;
      }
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
      const outer = signal ?? stopSignal();
      const stop = new AbortController();
      const stopping = stop.signal;
      const onOuter = () => stop.abort(outer.reason);
      if (outer.aborted) onOuter();
      else outer.addEventListener("abort", onOuter, { once: true });
      let updated = false;
      let timer: ReturnType<typeof setInterval> | undefined;
      const su = options.selfUpdate;
      if (su) {
        let checking = false;
        timer = setInterval(() => {
          if (checking || running > 0 || stopping.aborted) return;
          checking = true;
          void update(su)
            .then((r) => {
              if (r.outcome === "updated" && !stopping.aborted) {
                log.info("self_update_restart", { detail: r.detail });
                updated = true;
                stop.abort(new Error("self-update"));
              } else if (r.outcome === "failed") log.warn("self_update_failed", { code: r.code, detail: r.detail });
            })
            .finally(() => {
              checking = false;
            });
        }, su.everyMs ?? 10 * 60_000);
        timer.unref?.();
      }
      log.info("worker_started", { workerId, types, concurrency, apiUrl: base, ...(options.dataDir ? { dataDir: options.dataDir } : {}) });
      try {
        await Promise.all(Array.from({ length: Math.max(1, concurrency) }, (_, i) => slot(i, stopping)));
      } finally {
        if (timer) clearInterval(timer);
        outer.removeEventListener("abort", onOuter);
      }
      log.info("worker_stopped", { workerId, ...(updated ? { reason: "self-update" } : {}) });
      return updated ? "updated" : "stopped";
    },
    async runOnce() {
      if (!dataDirReady()) return false;
      const job = await claim(0);
      if (!job) return false;
      await execute(job, new AbortController().signal);
      return true;
    },
  };
}
