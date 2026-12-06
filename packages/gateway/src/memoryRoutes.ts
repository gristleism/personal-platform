import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  localDate,
  localParts,
  MEMORY_JOB_TYPE,
  MemoryApplyRequest,
  MemoryApplyResult,
  MemoryContext,
  MemoryEventsPage,
  type McpCaller,
} from "@platform/contracts";
import {
  createJobRoutes,
  createTokenAuth,
  enqueueJob,
  parse,
  readJson,
  requestLog,
  restrictTokenKind,
  type EventLog,
  type PlatformEnv,
} from "@platform/api";
import type { Federation, GatewayAppConfig } from "./federation";
import { applyRun, openConflicts, readCursors, searchMemories } from "./memory";
import { federationEventChecker } from "./memoryTools";

/**
 * The gateway's HTTP API for the memory worker on the Mac (docs/memory.md):
 * the platform token kit (`gw_dev_`, `gw_svc_`, `gw_wkr_` tokens; the first
 * one minted with OWNER_SETUP_TOKEN), the platform job queue with one job
 * type, `memory.nightly`, and the routes the worker reads and writes through.
 * Claude on the Mac never sees the token: the worker prepares files for it
 * and posts its result.
 */

export const MEMORY_TOKEN_PREFIX = "gw";
/** The caller the gateway uses to read the apps' logs for the memory worker. */
export const MEMORY_SYSTEM_CALLER: McpCaller = { userId: "gateway", clientId: "gateway-memory", clientName: "memory worker", scopes: ["mcp:read"] };
/** Most events per page the worker reads from one app. */
export const MEMORY_EVENTS_PAGE = 200;

export interface MemoryRoutesOptions {
  /** The apps whose events the memory worker reads (not those bound with `memory: "none"`). */
  apps: GatewayAppConfig[];
  /** Apps bound with `memory: "none"`: memories naming them are refused. */
  noMemoryApps?: string[];
  events: EventLog;
  federation(env: unknown): Federation;
  timeZone(env: unknown): string;
}

export function createMemoryRoutes(o: MemoryRoutesOptions) {
  const auth = createTokenAuth({ prefix: MEMORY_TOKEN_PREFIX, kinds: { device: "dev", service: "svc", worker: "wkr" }, events: o.events });
  const jobs = createJobRoutes({
    jobTypes: [MEMORY_JOB_TYPE],
    // A run reads up to a few thousand events and runs Claude: the worker heartbeats every 30 s.
    leaseSeconds: 180,
    events: o.events,
    validateOutput: (_type, value) => MemoryApplyResult.safeParse(value),
  });

  const app = new Hono<PlatformEnv>();
  app.use("*", requestLog);
  app.onError((err, c) => {
    if (err instanceof HTTPException) return err.getResponse();
    console.error(JSON.stringify({ msg: "unhandled_error", path: c.req.path, error: err.message, requestId: c.get("requestId") }));
    return c.json({ error: "internal_error", requestId: c.get("requestId") }, 500);
  });
  app.use("/v1/*", auth.requireAuth);
  app.use("/v1/*", restrictTokenKind({ kind: "worker", allowPrefixes: ["/v1/worker/jobs/", "/v1/memory/"], allowed: [["GET", /^\/v1\/me$/]] }));
  app.route("/v1/auth", auth.routes);
  app.get("/v1/me", (c) => c.json({ kind: c.get("auth").kind }));
  app.route("/v1/jobs", jobs.jobRoutes);
  app.route("/v1/worker/jobs", jobs.workerRoutes);

  const memory = new Hono<PlatformEnv>();
  memory.get("/context", async (c) => {
    const appIds = o.apps.map((a) => a.id);
    const timeZone = o.timeZone(c.env);
    const body = MemoryContext.parse({
      date: localDate(Date.now(), timeZone),
      timeZone,
      apps: o.apps.map(({ id, prefix, title }) => ({ id, prefix, title })),
      cursors: await readCursors(c.env.DB, appIds),
      active: await searchMemories(c.env.DB, { limit: 1000 }),
      conflicts: await openConflicts(c.env.DB),
    });
    return c.json(body);
  });

  memory.get("/events", async (c) => {
    const appId = c.req.query("app") ?? "";
    const cfg = o.apps.find((a) => a.id === appId);
    if (!cfg) return c.json({ error: "unknown_app" }, 404);
    const afterSeq = Math.max(0, Number(c.req.query("afterSeq") ?? 0) || 0);
    const { result } = await o
      .federation(c.env)
      .callTool(`${cfg.prefix}_events_recent`, { afterSeq, limit: MEMORY_EVENTS_PAGE }, MEMORY_SYSTEM_CALLER);
    if (!result.ok) return c.json({ error: "app_unavailable", message: result.error.message }, 502);
    const data = result.data as { events?: unknown[]; nextSeq?: number | null };
    return c.json(MemoryEventsPage.parse({ app: appId, events: data.events ?? [], nextSeq: data.nextSeq ?? null }));
  });

  memory.post("/apply", async (c) => {
    const req = parse(MemoryApplyRequest, await readJson(c.req));
    const job = await c.env.DB.prepare("SELECT type FROM jobs WHERE id = ?").bind(req.jobId).first<{ type: string }>();
    if (!job || job.type !== MEMORY_JOB_TYPE) return c.json({ error: "unknown_job" }, 404);
    const unknown = Object.keys(req.cursors).filter((a) => !o.apps.some((x) => x.id === a));
    if (unknown.length) return c.json({ error: "unknown_app", apps: unknown }, 400);
    const result = await applyRun(
      {
        db: c.env.DB,
        who: { author: `agent:job:${req.jobId}`, model: req.model ?? null, client: "memory worker", jobId: req.jobId, mayQuoteOwner: false },
        checkEvents: federationEventChecker(o.federation(c.env), o.apps, MEMORY_SYSTEM_CALLER),
        noMemoryApps: o.noMemoryApps ?? [],
        event: (input) => o.events.forRequest(c, input),
      },
      req,
    );
    console.log(JSON.stringify({ msg: "memory_applied", ...result, rejected: result.rejected.length }));
    return c.json(result);
  });

  app.route("/v1/memory", memory);
  app.notFound((c) => c.json({ error: "not_found" }, 404));
  return { app, auth };
}

/** Local hour at which the nightly run is queued (its date's run). */
export const MEMORY_RUN_HOUR = 4;

/**
 * Queues the night's `memory.nightly` once per local date, from MEMORY_RUN_HOUR
 * on (the gateway's hourly cron calls it). A date that already had a run, in any
 * state, gets none. Returns the job id when it queued one.
 */
export async function enqueueMemoryRun(db: D1Database, timeZone: string, now = Date.now()): Promise<string | null> {
  const { date, hour } = localParts(now, timeZone);
  if (hour < MEMORY_RUN_HOUR) return null;
  const dedupeKey = `${MEMORY_JOB_TYPE}:${date}`;
  const had = await db.prepare("SELECT 1 FROM jobs WHERE dedupe_key = ?").bind(dedupeKey).first();
  if (had) return null;
  const { job, created } = await enqueueJob(db, { type: MEMORY_JOB_TYPE, input: { date }, dedupeKey, maxAttempts: 2 });
  return created ? job.id : null;
}
