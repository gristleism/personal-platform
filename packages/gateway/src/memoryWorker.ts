/// <reference types="node" />
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  MEMORY_JOB_TYPE,
  MEMORY_OPS_MAX,
  MemoryApplyResult,
  MemoryContext,
  MemoryEventsPage,
  MemoryNightlyOutput,
  type Job,
} from "@platform/contracts";
import { createWorker, describeIssues, HttpError, JobError, runClaude, type AgentQuery, type JobContext, type WorkerOptions } from "@platform/worker";

/**
 * The memory worker (docs/memory.md): runs `memory.nightly` jobs from the
 * gateway's queue on the Mac. The worker, not Claude, talks to the gateway:
 * it writes the run's context and each app's new events as files, Claude
 * (Read and Write only) writes `out/memories.json`, and the worker posts it
 * to `/v1/memory/apply` with the cursors it read to.
 */

/** Most events one run reads per app; the rest wait for the next run (the cursor moves only to what was read). */
export const MEMORY_MAX_EVENTS_PER_APP = 2000;
/** Tools Claude gets: no web, no shell, no MCP. */
export const MEMORY_TOOLS = ["Read", "Write", "Glob", "Grep"];
/** Kinds the first phase writes; widen when Ian is happy with these. */
export const MEMORY_PHASE1_KINDS = ["fact", "summary"];

export interface MemoryJobOptions {
  /** The gateway, e.g. `https://personal-gateway-staging.example.workers.dev`. */
  gatewayUrl: string;
  /** A gateway worker token (`gw_wkr_...`). */
  token: string;
  /** Where job folders go (`<jobsDir>/<job id>`). */
  jobsDir: string;
  /** Kinds Claude may write. Default fact and summary (phase 1). */
  kinds?: string[];
  model?: string;
  maxTurns?: number;
  query?: AgentQuery;
  fetch?: typeof fetch;
}

const PROMPT = new URL("../prompts/memory.nightly.md", import.meta.url);

/** The prompt with its {{variables}} filled. */
export async function memoryPrompt(vars: Record<string, string>): Promise<string> {
  const text = await readFile(PROMPT, "utf8");
  return text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? "");
}

export function createMemoryJob(o: MemoryJobOptions) {
  const f = o.fetch ?? fetch;
  const kinds = o.kinds ?? MEMORY_PHASE1_KINDS;
  const call = async (path: string, init: RequestInit = {}) => {
    const res = await f(`${o.gatewayUrl.replace(/\/+$/, "")}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${o.token}`, "content-type": "application/json", ...(init.headers ?? {}) },
    });
    if (!res.ok) throw new HttpError(res.status, (await res.text()).slice(0, 300), `${init.method ?? "GET"} ${path}`);
    return res.json() as Promise<unknown>;
  };

  return async function handle(job: Job, ctx: JobContext): Promise<MemoryApplyResult> {
    const dir = join(o.jobsDir, job.id);
    await mkdir(join(dir, "events"), { recursive: true });
    await mkdir(join(dir, "out"), { recursive: true });

    ctx.progress("Reading the logs", 5);
    const context = MemoryContext.parse(await call("/v1/memory/context"));
    await writeFile(join(dir, "context.json"), JSON.stringify(context, null, 2));

    const cursors: Record<string, number> = {};
    const counts: string[] = [];
    let total = 0;
    for (const app of context.apps) {
      const start = context.cursors[app.id] ?? 0;
      let seq = start;
      const events: unknown[] = [];
      while (events.length < MEMORY_MAX_EVENTS_PER_APP) {
        ctx.signal.throwIfAborted();
        let page;
        try {
          page = MemoryEventsPage.parse(await call(`/v1/memory/events?app=${encodeURIComponent(app.id)}&afterSeq=${seq}`));
        } catch (e) {
          // An app that does not answer is read next time; the others go on.
          ctx.log.warn("memory_app_unavailable", { app: app.id, error: e instanceof Error ? e.message : String(e) });
          break;
        }
        if (!page.events.length) break;
        events.push(...page.events);
        seq = page.nextSeq ?? seq;
      }
      if (seq > start) cursors[app.id] = seq;
      await writeFile(join(dir, "events", `${app.id}.json`), JSON.stringify(events, null, 2));
      counts.push(`${app.id}: ${events.length}`);
      total += events.length;
    }

    const answered = context.conflicts.some((c) => c.status === "answered");
    let ops: MemoryNightlyOutput["ops"] = [];
    let model: string | undefined;
    if (total > 0 || answered) {
      ctx.progress("Writing memories", 30);
      const run = await runClaude({
        query: o.query,
        cwd: dir,
        prompt: await memoryPrompt({
          date: context.date,
          timeZone: context.timeZone,
          eventSummary: `New events tonight: ${counts.join(", ")}.`,
          maxOps: String(MEMORY_OPS_MAX),
          kinds:
            kinds.length >= 4
              ? "fact (a state with a period), preference (how Ian likes things), pattern (a regularity over at least 3 weeks), summary (one local day of one app)"
              : `only ${kinds.join(" and ")} for now (fact = a state with a period; summary = one local day of one app with activity)`,
          summaryRule: kinds.includes("summary")
            ? "Write one `summary` per app and local date that had events from Ian, in two or three sentences: what he did and what changed. Skip days with only system events."
            : "Write no summaries.",
        }),
        allowedTools: MEMORY_TOOLS,
        maxTurns: o.maxTurns ?? 60,
        model: o.model,
        signal: ctx.signal,
      });
      const out = MemoryNightlyOutput.safeParse(run.files.memories ?? null);
      if (!out.success) throw new JobError(`out/memories.json: ${describeIssues(out.error)}`, { retry: true });
      // Kinds outside this phase are dropped here, not sent.
      ops = out.data.ops.filter((op) => (op.op === "create" || op.op === "supersede" ? kinds.includes(op.memory.kind) : true));
      model = o.model;
    }

    ctx.progress("Saving", 90);
    const result = MemoryApplyResult.parse(
      await call("/v1/memory/apply", { method: "POST", body: JSON.stringify({ jobId: job.id, ops, cursors, ...(model ? { model } : {}) }) }),
    );
    await writeFile(join(dir, "result.json"), JSON.stringify(result, null, 2));
    return result;
  };
}

/** Runs the memory worker until stopped: `createWorker` with the one job type. */
export function runMemoryWorker(o: MemoryJobOptions & Omit<WorkerOptions, "apiUrl" | "token" | "handlers" | "fetch">) {
  const { gatewayUrl, token, jobsDir, kinds, model, maxTurns, query, fetch: f, ...worker } = o;
  return createWorker({
    ...worker,
    apiUrl: gatewayUrl,
    token,
    ...(f ? { fetch: f } : {}),
    handlers: { [MEMORY_JOB_TYPE]: createMemoryJob({ gatewayUrl, token, jobsDir, kinds, model, maxTurns, query, fetch: f }) },
    outputSchemas: { [MEMORY_JOB_TYPE]: MemoryApplyResult },
  }).run();
}
