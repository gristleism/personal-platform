import {
  EventActorKind,
  EventsSqlInput,
  EventsSqlResult,
  type EventActor,
  ErrorSource,
  MCP_RESULT_MAX_CHARS,
  MCP_TOOL_NAME,
  MCP_WRITE_SCOPE,
  McpCaller,
  redactArgs,
  type McpAccess,
  type McpAuditArgs,
  type McpErrorCode,
  type McpToolAnnotations,
  type McpToolDescriptor,
  type McpToolResult,
} from "@platform/contracts";
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import type { PlatformBindings } from "./env";
import { errorStatement } from "./errors";
import { mcpActor, recentEvents, runReadOnlySql, SqlRefused, sqlSchema, type EventLog } from "./events";
import { jobFromRow } from "./jobs";

/**
 * MCP tools an app offers the gateway (`docs/mcp-gateway.md` in the platform
 * repo). The app defines tools with `defineTool`, collects them with
 * `createToolRegistry`, and exports `createMcpEntrypoint(WorkerEntrypoint,
 * registry)` from its Worker as `McpEntrypoint`. The gateway reaches it only
 * through a service binding, so the entrypoint needs no token of its own.
 */

/** What a tool's `run` gets. `env` is the app's Worker env; the caller is vouched for by the gateway. */
export interface McpToolContext<E extends PlatformBindings = PlatformBindings> {
  env: E;
  caller: McpCaller;
  /** The caller as an event-log actor (`agent`, `mcp:<client>`), for the events a write tool records. */
  actor: EventActor;
  /** The app's event log, when the registry was given one. */
  events?: EventLog<E>;
  waitUntil(promise: Promise<unknown>): void;
}

/** Thrown by a tool's `run` for an expected failure; anything else becomes `internal`. */
export class McpToolError extends Error {
  constructor(
    readonly code: McpErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface ToolDefinition<I extends z.ZodTypeAny, O extends z.ZodTypeAny, E extends PlatformBindings> {
  /** Lower snake case; the gateway shows it as `<app prefix>_<name>`. */
  name: string;
  title: string;
  /** What the tool returns and when to use it: this is what the model reads. */
  description: string;
  access: McpAccess;
  /** zod object schema of the arguments. */
  input: I;
  /** zod schema of the result; checked before it is returned. */
  output?: O;
  /** Extra hints; `readOnlyHint` follows from `access`. */
  annotations?: Omit<McpToolAnnotations, "readOnlyHint">;
  run(ctx: McpToolContext<E>, input: z.output<I>): Promise<z.input<O>> | z.input<O>;
  /**
   * For a big write (starts work on the Mac, replaces a whole setting): the
   * tool gets a `confirm` argument, and a call without `confirm: true` answers
   * `{done: false, preview, next}` from this and changes nothing. Only the
   * confirmed call runs `run` (and counts as a write).
   */
  confirm?: { preview(ctx: McpToolContext<E>, input: z.output<I>): Promise<unknown> | unknown };
  /** Rendering for the model; default pretty JSON. */
  render?(output: z.output<O>): string;
  /**
   * `keys`: audit logs (the gateway's `mcp_calls`, this app's `mcp.tool_called`
   * event) keep only the argument keys, numbers, booleans and id fields, never
   * the text (`redactArgs`). Default: the registry's `audit`, else `full`.
   */
  audit?: McpAuditArgs;
}

export interface McpTool<E extends PlatformBindings = PlatformBindings> {
  descriptor: McpToolDescriptor;
  /** True when the tool previews unless called with `confirm: true`. */
  confirms?: boolean;
  invoke(ctx: McpToolContext<E>, args: unknown): Promise<McpToolResult>;
}

const toJsonSchema = (schema: z.ZodTypeAny): Record<string, unknown> => {
  const json = zodToJsonSchema(schema, { $refStrategy: "none", target: "jsonSchema7" }) as Record<string, unknown>;
  delete json.$schema;
  return json;
};

const fail = (code: McpErrorCode, message: string): McpToolResult => ({ ok: false, error: { code, message } });

const issuesText = (error: z.ZodError) =>
  error.issues
    .slice(0, 10)
    .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
    .join("; ");

export function defineTool<I extends z.ZodTypeAny, O extends z.ZodTypeAny = z.ZodUnknown, E extends PlatformBindings = PlatformBindings>(
  def: ToolDefinition<I, O, E>,
): McpTool<E> {
  if (!MCP_TOOL_NAME.test(def.name)) throw new Error(`MCP tool name ${JSON.stringify(def.name)} must match ${MCP_TOOL_NAME}`);
  if (def.confirm && def.access !== "write") throw new Error(`MCP tool ${def.name}: only write tools take confirm`);
  let inputType: z.ZodTypeAny = def.input;
  if (def.confirm) {
    if (!(def.input instanceof z.ZodObject)) throw new Error(`MCP tool ${def.name}: input must be a zod object`);
    inputType = def.input.extend({
      confirm: z.boolean().optional().describe("true to do it; without it the tool only previews what would happen and changes nothing."),
    });
  }
  const inputSchema = toJsonSchema(inputType);
  if (inputSchema.type !== "object") throw new Error(`MCP tool ${def.name}: input must be a zod object`);
  const description = def.confirm
    ? `${def.description} Asks first: without confirm: true it only answers a preview; show it to Ian and call again with confirm: true if he agrees.`
    : def.description;
  const descriptor: McpToolDescriptor = {
    name: def.name,
    title: def.title,
    description,
    access: def.access,
    inputSchema,
    ...(def.output ? { outputSchema: toJsonSchema(def.output) } : {}),
    annotations: {
      ...(def.access === "write" ? { destructiveHint: false, openWorldHint: false } : { openWorldHint: false }),
      ...def.annotations,
      readOnlyHint: def.access === "read",
    },
    ...(def.audit ? { audit: def.audit } : {}),
  };
  return {
    descriptor,
    confirms: Boolean(def.confirm),
    async invoke(ctx, args) {
      const input = inputType.safeParse(args ?? {});
      if (!input.success) return fail("invalid_input", issuesText(input.error));
      if (def.confirm && (input.data as { confirm?: boolean }).confirm !== true) {
        const preview = await def.confirm.preview(ctx, input.data as z.output<I>);
        const data = { done: false, preview, next: "Nothing changed. Call again with the same arguments and confirm: true to do it." };
        return { ok: true, data, text: JSON.stringify(data, null, 2) };
      }
      const raw = await def.run(ctx, input.data as z.output<I>);
      let data: unknown = raw;
      if (def.output) {
        const out = def.output.safeParse(raw);
        if (!out.success) throw new Error(`MCP tool ${def.name} returned an invalid result: ${issuesText(out.error)}`);
        data = out.data;
      }
      const text = def.render ? def.render(data as z.output<O>) : JSON.stringify(data, null, 2) ?? "null";
      if (text.length > MCP_RESULT_MAX_CHARS) {
        return fail("too_large", `The result is ${text.length} characters (limit ${MCP_RESULT_MAX_CHARS}); ask for less (a smaller limit or a narrower filter).`);
      }
      return { ok: true, data, text };
    },
  };
}

export interface ToolRegistryOptions<E extends PlatformBindings> {
  tools: McpTool<E>[];
  /**
   * The platform's own read tools: `status` and `errors` always,
   * `telemetry_summary` when `telemetry` is set, `jobs` / `job` when `jobs`
   * is set (only for apps on the platform job queue, `createJobRoutes`).
   */
  platformTools?: { telemetry?: boolean; jobs?: boolean; events?: boolean; eventsSql?: boolean };
  /**
   * Default audit mode for this app's tools that set none (`ToolDefinition.audit`).
   * `keys` keeps their argument text out of every audit log.
   */
  audit?: McpAuditArgs;
  /**
   * The app's event log. Each successful `write` tool call is recorded as
   * `mcp.tool_called` (tool name and a cut summary of the arguments), and tools
   * get it as `ctx.events` for their own events. Reads are not recorded here
   * (the gateway's audit log has them).
   */
  events?: EventLog<E>;
  /** Kill switch, read on every call; default: the env var `MCP_ENABLED` is not "0" or "false". */
  enabled?(env: E): boolean;
  /**
   * Write tools. `enabled` is read on every write call; default: the env var
   * `MCP_WRITES` is "1" (so writes are off until the app turns them on).
   * `perHour` caps confirmed writes through MCP (counted from the
   * `mcp.tool_called` events of the last hour); default 30. A registry with
   * write tools needs `events`.
   */
  writes?: { enabled?(env: E): boolean; perHour?: number };
}

/** Confirmed MCP writes allowed per app per hour unless the app says otherwise. */
export const MCP_WRITES_PER_HOUR = 30;

export interface ToolRegistry<E extends PlatformBindings = PlatformBindings> {
  list(): McpToolDescriptor[];
  call(name: string, args: unknown, caller: unknown, ctx: { env: E; waitUntil(p: Promise<unknown>): void }): Promise<McpToolResult>;
}

const writesEnabled = (env: PlatformBindings) => (env as unknown as { MCP_WRITES?: string }).MCP_WRITES === "1";

const defaultEnabled = (env: PlatformBindings) => {
  const v = (env as unknown as { MCP_ENABLED?: string }).MCP_ENABLED;
  return v !== "0" && v !== "false";
};

export function createToolRegistry<E extends PlatformBindings>(options: ToolRegistryOptions<E>): ToolRegistry<E> {
  const audit = options.audit;
  const appTools =
    audit && audit !== "full"
      ? options.tools.map((t) => (t.descriptor.audit ? t : { ...t, descriptor: { ...t.descriptor, audit } }))
      : options.tools;
  const tools = [...platformTools<E>(options.platformTools ?? {}), ...appTools];
  const byName = new Map<string, McpTool<E>>();
  for (const t of tools) {
    if (byName.has(t.descriptor.name)) throw new Error(`MCP tool ${t.descriptor.name} is defined twice`);
    byName.set(t.descriptor.name, t);
  }
  const enabled = options.enabled ?? defaultEnabled;
  const hasWrites = tools.some((t) => t.descriptor.access === "write");
  if (hasWrites && !options.events) throw new Error("createToolRegistry: write tools need the app's event log (events)");
  const writesOn = options.writes?.enabled ?? writesEnabled;
  const perHour = options.writes?.perHour ?? MCP_WRITES_PER_HOUR;
  return {
    list: () => tools.map((t) => t.descriptor),
    async call(name, args, rawCaller, { env, waitUntil }) {
      if (!enabled(env)) return fail("disabled", "MCP access to this app is turned off (MCP_ENABLED).");
      const caller = McpCaller.safeParse(rawCaller);
      if (!caller.success) return fail("forbidden", "No valid caller.");
      const tool = byName.get(name);
      if (!tool) return fail("unknown_tool", `No tool named ${name}.`);
      if (tool.descriptor.access === "write" && !caller.data.scopes.includes(MCP_WRITE_SCOPE)) {
        return fail("forbidden", `${name} changes data and needs the ${MCP_WRITE_SCOPE} scope.`);
      }
      const actor = mcpActor(caller.data);
      const isWrite = tool.descriptor.access === "write";
      // A preview (a confirm tool called without confirm: true) changes nothing and is not counted.
      const changes = isWrite && (!tool.confirms || (args as { confirm?: unknown } | null)?.confirm === true);
      if (isWrite && !writesOn(env)) return fail("disabled", "Changes through MCP are turned off for this app (MCP_WRITES).");
      if (changes) {
        const since = new Date(Date.now() - 3_600_000).toISOString();
        const row = await env.DB.prepare("SELECT count(*) AS n FROM events WHERE type = 'mcp.tool_called' AND occurred_at >= ?").bind(since).first<{ n: number }>();
        if ((row?.n ?? 0) >= perHour) {
          return fail("unavailable", `This app takes at most ${perHour} changes an hour through MCP; try again later.`);
        }
      }
      try {
        const result = await tool.invoke({ env, caller: caller.data, actor, events: options.events, waitUntil }, args);
        if (result.ok && changes && options.events) {
          await options.events
            .statement(env.DB, env, actor, { type: "mcp.tool_called", payload: { tool: name, args: tool.descriptor.audit === "keys" ? redactArgs(args) : summarizeArgs(args) } })
            .run()
            .catch((e: unknown) => console.error(JSON.stringify({ msg: "mcp_event_failed", tool: name, error: e instanceof Error ? e.message : String(e) })));
        }
        return result;
      } catch (e) {
        if (e instanceof McpToolError) return fail(e.code, e.message);
        const err = e instanceof Error ? e : new Error(String(e));
        console.error(JSON.stringify({ msg: "mcp_tool_failed", tool: name, error: err.message }));
        const source: ErrorSource = "http";
        waitUntil(
          errorStatement(env.DB, env, {
            source,
            method: "MCP",
            route: `mcp/${name}`,
            message: err.message,
            stack: err.stack,
            detail: { clientId: caller.data.clientId },
          })
            .run()
            .catch(() => undefined),
        );
        return fail("internal", `${name} failed: ${err.message}`);
      }
    },
  };
}

/**
 * A class like `WorkerEntrypoint` from `cloudflare:workers`, whose instances
 * have (protected) `env` and `ctx`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type EntrypointBase = abstract new (...args: any[]) => object;

/**
 * The app's `McpEntrypoint`: `export class McpEntrypoint extends
 * createMcpEntrypoint(WorkerEntrypoint, registry) {}`. The base is passed in
 * so this kit never imports `cloudflare:workers` (and runs in Node tests).
 */
export function createMcpEntrypoint<E extends PlatformBindings, B extends EntrypointBase>(Base: B, registry: ToolRegistry<E>) {
  abstract class McpEntrypointBase extends Base {
    async listTools(): Promise<McpToolDescriptor[]> {
      return registry.list();
    }
    async callTool(name: string, args: unknown, caller: McpCaller): Promise<McpToolResult> {
      const { env, ctx } = this as unknown as { env: E; ctx: ExecutionContext };
      return registry.call(name, args, caller, { env, waitUntil: (p) => ctx.waitUntil(p) });
    }
  }
  return McpEntrypointBase;
}

// ---- platform tools ---------------------------------------------------------


/** Arguments with long strings cut and deep values flattened, for the `mcp.tool_called` event. */
function summarizeArgs(args: unknown, depth = 0): unknown {
  if (typeof args === "string") return args.length > 200 ? `${args.slice(0, 200)}…` : args;
  if (args === null || typeof args !== "object") return args;
  if (depth >= 2) return Array.isArray(args) ? `[${args.length} items]` : "{…}";
  if (Array.isArray(args)) return args.slice(0, 20).map((a) => summarizeArgs(a, depth + 1));
  return Object.fromEntries(Object.entries(args).slice(0, 30).map(([k, v]) => [k, summarizeArgs(v, depth + 1)]));
}

function platformTools<E extends PlatformBindings>(opts: { telemetry?: boolean; jobs?: boolean; events?: boolean; eventsSql?: boolean }): McpTool<E>[] {
  const list: McpTool<E>[] = [
    defineTool({
      name: "status",
      title: "App status",
      description: "The app's environment and deployed git sha. Use it to check which build is answering.",
      access: "read",
      input: z.object({}),
      output: z.object({ environment: z.string(), gitSha: z.string() }),
      run: ({ env }) => ({ environment: env.ENVIRONMENT, gitSha: env.GIT_SHA || "unknown" }),
    }) as McpTool<E>,
    defineTool({
      name: "errors",
      title: "Recent errors",
      description:
        "Server errors stored in the app's error log (unhandled request errors, failed crons and queue batches, errors the phone app reported) plus each cron's last run, newest first.",
      access: "read",
      input: z.object({
        sinceMinutes: z.number().int().min(1).max(43_200).default(120).describe("How far back to look, in minutes (default 120)."),
        source: z.enum(["http", "cron", "queue", "app"]).optional().describe("Only errors from this source."),
        limit: z.number().int().min(1).max(100).default(20),
      }),
      run: async ({ env }, q) => {
        const since = new Date(Date.now() - q.sinceMinutes * 60_000).toISOString();
        const [errors, crons] = await env.DB.batch([
          env.DB.prepare(
            `SELECT at, source, request_id AS requestId, method, route, status, message, substr(stack, 1, 1500) AS stack, git_sha AS gitSha
             FROM error_log WHERE at >= ?${q.source ? " AND source = ?" : ""} ORDER BY at DESC, id DESC LIMIT ?`,
          ).bind(...(q.source ? [since, q.source, q.limit] : [since, q.limit])),
          env.DB.prepare("SELECT cron, last_run_at AS lastRunAt, last_ok_at AS lastOkAt, last_error AS lastError FROM cron_runs ORDER BY cron"),
        ]);
        return { errors: errors!.results, crons: crons!.results };
      },
    }) as McpTool<E>,
  ];
  if (opts.telemetry) {
    list.push(
      defineTool({
        name: "telemetry_summary",
        title: "Telemetry summary",
        description: "Count, average, p50 and p95 of one telemetry metric the app reports (for example a timing in ms), over a recent window.",
        access: "read",
        input: z.object({
          name: z.string().min(1).max(64).describe("Metric name, as the app reports it."),
          sinceMinutes: z.number().int().min(1).max(43_200).default(1440),
        }),
        run: async ({ env }, q) => {
          const since = new Date(Date.now() - q.sinceMinutes * 60_000).toISOString();
          const rows = await env.DB.prepare("SELECT value FROM telemetry_events WHERE name = ? AND at >= ? ORDER BY value LIMIT 10000")
            .bind(q.name, since)
            .all<{ value: number }>();
          const values = rows.results.map((r) => r.value);
          const pick = (p: number) => (values.length ? values[Math.min(values.length - 1, Math.floor(p * values.length))]! : null);
          const avg = values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
          return { name: q.name, sinceMinutes: q.sinceMinutes, count: values.length, avg, p50: pick(0.5), p95: pick(0.95) };
        },
      }) as McpTool<E>,
    );
  }
  if (opts.jobs) {
    list.push(
      defineTool({
        name: "jobs",
        title: "Background jobs",
        description: "The app's background jobs (worker queue), newest first, optionally by status or type.",
        access: "read",
        input: z.object({
          status: z.enum(["queued", "running", "done", "failed", "cancelled"]).optional(),
          type: z.string().max(64).optional(),
          limit: z.number().int().min(1).max(100).default(20),
        }),
        run: async ({ env }, q) => {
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
          const rows = await env.DB.prepare(
            `SELECT * FROM jobs${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC LIMIT ?`,
          )
            .bind(...binds, q.limit)
            .all();
          return { jobs: rows.results.map((r) => jobSummary(jobFromRow(r as Parameters<typeof jobFromRow>[0]))) };
        },
      }) as McpTool<E>,
      defineTool({
        name: "job",
        title: "One background job",
        description: "One background job by id, with its input, output, progress and error.",
        access: "read",
        input: z.object({ id: z.string().min(1).max(100) }),
        run: async ({ env }, q) => {
          const row = await env.DB.prepare("SELECT * FROM jobs WHERE id = ?").bind(q.id).first();
          if (!row) throw new McpToolError("not_found", `No job ${q.id}.`);
          return jobFromRow(row as Parameters<typeof jobFromRow>[0]);
        },
      }) as McpTool<E>,
    );
  }
  if (opts.events) {
    // eventsSql: false leaves out events_sql and sql_schema, for an app whose tables hold other people's details.
    const sql = opts.eventsSql !== false;
    list.push(...(eventTools() as McpTool<E>[]).filter((t) => sql || t.descriptor.name === "events_recent"));
  }
  return list;
}

/** The event log's read tools (platform docs/event-log.md). */
function eventTools(): McpTool[] {
  return [
    defineTool({
      name: "events_recent",
      title: "Event log",
      description:
        "The app's event log: what happened, who did it (human = Ian, agent = the worker, Claude or a service token, system = crons), to which entity, when. " +
        "Newest first; with afterSeq, oldest first from that point (to read everything new since a previous call). Use events_sql for anything these filters cannot say.",
      access: "read",
      input: z.object({
        type: z.string().max(64).optional().describe("An event type (item.paused), or a prefix ending in .* (job.*)."),
        entityType: z.string().max(64).optional(),
        entityId: z.string().max(200).optional(),
        actorKind: EventActorKind.optional(),
        since: z.string().datetime({ offset: true }).optional().describe("Only events at or after this time (ISO 8601)."),
        until: z.string().datetime({ offset: true }).optional().describe("Only events before this time (ISO 8601)."),
        afterSeq: z.number().int().min(0).optional().describe("Return events after this seq, oldest first; pass the last call's nextSeq."),
        limit: z.number().int().min(1).max(200).default(50),
      }),
      run: ({ env }, q) => recentEvents(env.DB, q),
    }),
    defineTool({
      name: "events_sql",
      title: "Query the app's data with SQL",
      description:
        "Runs one read-only SQLite query (SELECT or WITH) on the app's database: the append-only `events` table (seq, id, app, type, actor_kind, actor_id, via, " +
        "entity_type, entity_id, payload JSON, occurred_at, recorded_at, local_date, correlation, caused_by, v) and every other table except those holding secrets. " +
        "Call sql_schema first to see the tables and event types. Use json_extract(payload, '$.x') for payload fields and ? placeholders with params.",
      access: "read",
      input: EventsSqlInput,
      output: EventsSqlResult,
      run: async ({ env }, q) => {
        try {
          return await runReadOnlySql(env.DB, q);
        } catch (e) {
          if (e instanceof SqlRefused) throw new McpToolError("invalid_input", e.message);
          const message = e instanceof Error ? e.message : String(e);
          // SQLite errors (syntax, unknown column) are the query's fault, not the app's.
          if (/SQLITE|syntax|no such|D1_/i.test(message)) throw new McpToolError("invalid_input", message);
          throw e;
        }
      },
    }),
    defineTool({
      name: "sql_schema",
      title: "Database schema",
      description: "The app's tables and columns (secret tables left out) and the event types in its event log with counts, for writing events_sql queries.",
      access: "read",
      input: z.object({}),
      run: ({ env }) => sqlSchema(env.DB),
    }),
  ];
}

const jobSummary = (j: ReturnType<typeof jobFromRow>) => {
  const { input: _input, output: _output, ...rest } = j as Record<string, unknown>;
  return rest;
};

