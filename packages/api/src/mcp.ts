import {
  ErrorSource,
  MCP_RESULT_MAX_CHARS,
  MCP_TOOL_NAME,
  MCP_WRITE_SCOPE,
  McpCaller,
  type McpAccess,
  type McpErrorCode,
  type McpToolAnnotations,
  type McpToolDescriptor,
  type McpToolResult,
} from "@platform/contracts";
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import type { PlatformBindings } from "./env";
import { errorStatement } from "./errors";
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
  /** Rendering for the model; default pretty JSON. */
  render?(output: z.output<O>): string;
}

export interface McpTool<E extends PlatformBindings = PlatformBindings> {
  descriptor: McpToolDescriptor;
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
  const inputSchema = toJsonSchema(def.input);
  if (inputSchema.type !== "object") throw new Error(`MCP tool ${def.name}: input must be a zod object`);
  const descriptor: McpToolDescriptor = {
    name: def.name,
    title: def.title,
    description: def.description,
    access: def.access,
    inputSchema,
    ...(def.output ? { outputSchema: toJsonSchema(def.output) } : {}),
    annotations: {
      ...(def.access === "write" ? { destructiveHint: false, openWorldHint: false } : { openWorldHint: false }),
      ...def.annotations,
      readOnlyHint: def.access === "read",
    },
  };
  return {
    descriptor,
    async invoke(ctx, args) {
      const input = def.input.safeParse(args ?? {});
      if (!input.success) return fail("invalid_input", issuesText(input.error));
      const raw = await def.run(ctx, input.data);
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
  platformTools?: { telemetry?: boolean; jobs?: boolean };
  /** Kill switch, read on every call; default: the env var `MCP_ENABLED` is not "0" or "false". */
  enabled?(env: E): boolean;
}

export interface ToolRegistry<E extends PlatformBindings = PlatformBindings> {
  list(): McpToolDescriptor[];
  call(name: string, args: unknown, caller: unknown, ctx: { env: E; waitUntil(p: Promise<unknown>): void }): Promise<McpToolResult>;
}

const defaultEnabled = (env: PlatformBindings) => {
  const v = (env as unknown as { MCP_ENABLED?: string }).MCP_ENABLED;
  return v !== "0" && v !== "false";
};

export function createToolRegistry<E extends PlatformBindings>(options: ToolRegistryOptions<E>): ToolRegistry<E> {
  const tools = [...platformTools<E>(options.platformTools ?? {}), ...options.tools];
  const byName = new Map<string, McpTool<E>>();
  for (const t of tools) {
    if (byName.has(t.descriptor.name)) throw new Error(`MCP tool ${t.descriptor.name} is defined twice`);
    byName.set(t.descriptor.name, t);
  }
  const enabled = options.enabled ?? defaultEnabled;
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
      try {
        return await tool.invoke({ env, caller: caller.data, waitUntil }, args);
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


function platformTools<E extends PlatformBindings>(opts: { telemetry?: boolean; jobs?: boolean }): McpTool<E>[] {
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
  return list;
}

const jobSummary = (j: ReturnType<typeof jobFromRow>) => {
  const { input: _input, output: _output, ...rest } = j as Record<string, unknown>;
  return rest;
};

