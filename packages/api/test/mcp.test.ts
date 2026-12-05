import { describe, expect, it } from "vitest";
import { z } from "zod";
import { McpToolDescriptor, type McpCaller } from "@platform/contracts";
import { createEventLog, createMcpEntrypoint, createToolRegistry, defineTool, enqueueJob, McpToolError, type PlatformBindings } from "../src";
import { sqliteD1 } from "./sqliteD1";

const reader: McpCaller = { userId: "github-1", clientId: "https://claude.ai/oauth/mcp-oauth-client-metadata", scopes: ["mcp:read"] };
const writer: McpCaller = { ...reader, scopes: ["mcp:read", "mcp:write"] };

const events = createEventLog({ app: "demo" });

function setup(extra: Partial<PlatformBindings & { MCP_ENABLED: string; MCP_WRITES: string }> = {}) {
  const { db, sql } = sqliteD1();
  const env = { DB: db, ENVIRONMENT: "test", GIT_SHA: "abc123", MCP_WRITES: "1", ...extra } as PlatformBindings;
  const pending: Promise<unknown>[] = [];
  const ctx = { env, waitUntil: (p: Promise<unknown>) => void pending.push(p) };
  return { db, sql, env, ctx, pending };
}

const echo = defineTool({
  name: "echo",
  title: "Echo",
  description: "Returns its input.",
  access: "read",
  input: z.object({ text: z.string().max(10), times: z.number().int().default(1) }),
  output: z.object({ text: z.string() }),
  run: (_ctx, q) => ({ text: q.text.repeat(q.times) }),
});

const note = defineTool({
  name: "note_add",
  title: "Add a note",
  description: "Adds a note.",
  access: "write",
  input: z.object({ text: z.string() }),
  run: () => ({ added: true }),
});

describe("defineTool", () => {
  it("describes the tool with JSON Schema and hints from its access", () => {
    expect(McpToolDescriptor.parse(echo.descriptor)).toEqual(echo.descriptor);
    expect(echo.descriptor.inputSchema).toMatchObject({
      type: "object",
      properties: { text: { type: "string", maxLength: 10 }, times: { type: "integer", default: 1 } },
      required: ["text"],
    });
    expect(echo.descriptor.inputSchema.$schema).toBeUndefined();
    expect(echo.descriptor.annotations).toEqual({ openWorldHint: false, readOnlyHint: true });
    expect(note.descriptor.annotations).toEqual({ destructiveHint: false, openWorldHint: false, readOnlyHint: false });
  });

  it("refuses bad names and non-object inputs", () => {
    const base = { title: "x", description: "x", access: "read" as const, run: () => null };
    expect(() => defineTool({ ...base, name: "Bad-Name", input: z.object({}) })).toThrow(/must match/);
    expect(() => defineTool({ ...base, name: "ok", input: z.string() as unknown as z.AnyZodObject })).toThrow(/zod object/);
  });
});

describe("createToolRegistry", () => {
  it("lists platform tools first, then the app's", () => {
    const reg = createToolRegistry({ tools: [echo, note], platformTools: { telemetry: true, jobs: true }, events });
    expect(reg.list().map((t) => t.name)).toEqual(["status", "errors", "telemetry_summary", "jobs", "job", "echo", "note_add"]);
    expect(() => createToolRegistry({ tools: [echo, echo] })).toThrow(/twice/);
  });

  it("validates input, defaults, output and renders JSON", async () => {
    const { ctx } = setup();
    const reg = createToolRegistry({ tools: [echo] });
    expect(await reg.call("echo", { text: "ab", times: 2 }, reader, ctx)).toEqual({
      ok: true,
      data: { text: "abab" },
      text: JSON.stringify({ text: "abab" }, null, 2),
    });
    const bad = await reg.call("echo", { text: "much too long" }, reader, ctx);
    expect(bad).toEqual({ ok: false, error: { code: "invalid_input", message: "text: String must contain at most 10 character(s)" } });
    expect(await reg.call("nope", {}, reader, ctx)).toMatchObject({ ok: false, error: { code: "unknown_tool" } });
  });

  it("needs mcp:write for write tools and a valid caller for anything", async () => {
    const { ctx } = setup();
    const reg = createToolRegistry({ tools: [note], events });
    expect(await reg.call("note_add", { text: "x" }, reader, ctx)).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(await reg.call("note_add", { text: "x" }, writer, ctx)).toMatchObject({ ok: true, data: { added: true } });
    expect(await reg.call("note_add", { text: "x" }, { userId: "x" }, ctx)).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });

  it("is off when MCP_ENABLED is 0 or false", async () => {
    const reg = createToolRegistry({ tools: [echo] });
    for (const v of ["0", "false"]) {
      const { ctx } = setup({ MCP_ENABLED: v });
      expect(await reg.call("echo", { text: "a" }, reader, ctx)).toMatchObject({ ok: false, error: { code: "disabled" } });
    }
    const { ctx } = setup({ MCP_ENABLED: "1" });
    expect(await reg.call("echo", { text: "a" }, reader, ctx)).toMatchObject({ ok: true });
  });

  it("turns expected failures into their code and others into internal + an error_log row", async () => {
    const boom = defineTool({
      name: "boom",
      title: "Boom",
      description: "Fails.",
      access: "read",
      input: z.object({ how: z.enum(["missing", "crash"]) }),
      run: (_c, q) => {
        if (q.how === "missing") throw new McpToolError("not_found", "No such thing.");
        throw new Error("kaput");
      },
    });
    const { ctx, sql, pending } = setup();
    const reg = createToolRegistry({ tools: [boom] });
    expect(await reg.call("boom", { how: "missing" }, reader, ctx)).toEqual({ ok: false, error: { code: "not_found", message: "No such thing." } });
    expect(await reg.call("boom", { how: "crash" }, reader, ctx)).toEqual({ ok: false, error: { code: "internal", message: "boom failed: kaput" } });
    await Promise.all(pending);
    const rows = sql.prepare("SELECT source, method, route, message, git_sha FROM error_log").all();
    expect(rows.map((r) => ({ ...r }))).toEqual([{ source: "http", method: "MCP", route: "mcp/boom", message: "kaput", git_sha: "abc123" }]);
  });

  it("refuses results over the size cap", async () => {
    const big = defineTool({ name: "big", title: "Big", description: "Big.", access: "read", input: z.object({}), run: () => "x".repeat(200_000) });
    const { ctx } = setup();
    expect(await createToolRegistry({ tools: [big] }).call("big", {}, reader, ctx)).toMatchObject({ ok: false, error: { code: "too_large" } });
  });
});

describe("platform tools", () => {
  it("status, errors, telemetry_summary, jobs and job read the platform tables", async () => {
    const { ctx, db, sql } = setup();
    const reg = createToolRegistry({ tools: [], platformTools: { telemetry: true, jobs: true } });
    expect(await reg.call("status", {}, reader, ctx)).toMatchObject({ ok: true, data: { environment: "test", gitSha: "abc123" } });

    const now = new Date().toISOString();
    sql.prepare("INSERT INTO error_log (at, source, message) VALUES (?, 'cron', 'cron broke')").run(now);
    sql.prepare("INSERT INTO cron_runs (cron, last_run_at) VALUES ('*/5 * * * *', ?)").run(now);
    const errors = await reg.call("errors", {}, reader, ctx);
    expect(errors).toMatchObject({ ok: true, data: { errors: [{ source: "cron", message: "cron broke" }], crons: [{ cron: "*/5 * * * *" }] } });
    expect(await reg.call("errors", { source: "http" }, reader, ctx)).toMatchObject({ ok: true, data: { errors: [] } });

    for (const v of [10, 20, 30, 40]) sql.prepare("INSERT INTO telemetry_events (name, value, at) VALUES ('load_ms', ?, ?)").run(v, now);
    expect(await reg.call("telemetry_summary", { name: "load_ms" }, reader, ctx)).toMatchObject({
      ok: true,
      data: { count: 4, avg: 25, p50: 30, p95: 40 },
    });

    const { job } = await enqueueJob(db, { type: "summarise", input: { url: "https://example.com" } });
    const jobs = await reg.call("jobs", { status: "queued" }, reader, ctx);
    expect(jobs).toMatchObject({ ok: true, data: { jobs: [{ id: job.id, type: "summarise", status: "queued" }] } });
    expect((jobs as { data: { jobs: Record<string, unknown>[] } }).data.jobs[0]!.input).toBeUndefined();
    expect(await reg.call("job", { id: job.id }, reader, ctx)).toMatchObject({ ok: true, data: { id: job.id, input: { url: "https://example.com" } } });
    expect(await reg.call("job", { id: "nope" }, reader, ctx)).toMatchObject({ ok: false, error: { code: "not_found" } });
  });
});

describe("createMcpEntrypoint", () => {
  it("exposes listTools and callTool on a WorkerEntrypoint-shaped base", async () => {
    const { env, pending } = setup();
    abstract class FakeEntrypoint {
      constructor(
        readonly ctx: ExecutionContext,
        readonly env: PlatformBindings,
      ) {}
    }
    class McpEntrypoint extends createMcpEntrypoint(FakeEntrypoint, createToolRegistry({ tools: [echo] })) {}
    const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException() {} } as unknown as ExecutionContext;
    const ep = new McpEntrypoint(ctx, env);
    expect((await ep.listTools()).map((t) => t.name)).toEqual(["status", "errors", "echo"]);
    expect(await ep.callTool("echo", { text: "hi" }, reader)).toMatchObject({ ok: true, data: { text: "hi" } });
  });
});
