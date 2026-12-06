import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { z } from "zod";
import type { McpCaller } from "@platform/contracts";
import {
  actorFromAuth,
  createEventLog,
  createRouteCaller,
  createToolRegistry,
  defineTool,
  pathMatches,
  type PlatformBindings,
  type PlatformEnv,
} from "../src";
import { sqliteD1 } from "./sqliteD1";

const writer: McpCaller = { userId: "github-1", clientId: "https://claude.ai/x", clientName: "Claude", scopes: ["mcp:read", "mcp:write"] };
const events = createEventLog({ app: "demo" });

/** A tiny app: notes in a table, each change recorded with the request's actor, like an app route does. */
function setup(extra: Record<string, string> = { MCP_WRITES: "1" }) {
  const { db, sql } = sqliteD1();
  sql.exec("CREATE TABLE notes (id TEXT PRIMARY KEY, text TEXT NOT NULL)");
  const env = { DB: db, ENVIRONMENT: "test", GIT_SHA: "abc", ...extra } as PlatformBindings;
  const notes = new Hono<PlatformEnv>();
  notes.get("/", async (c) => c.json((await c.env.DB.prepare("SELECT * FROM notes ORDER BY id").all()).results));
  notes.get("/:id", async (c) => {
    const row = await c.env.DB.prepare("SELECT * FROM notes WHERE id = ?").bind(c.req.param("id")).first();
    return row ? c.json(row) : c.json({ error: "not_found" }, 404);
  });
  notes.post("/", async (c) => {
    const body = (await c.req.json()) as { id?: string; text?: string };
    if (!body.id || !body.text) return c.json({ error: "bad_request" }, 400);
    await c.env.DB.batch([
      c.env.DB.prepare("INSERT INTO notes (id, text) VALUES (?, ?)").bind(body.id, body.text),
      events.forRequest(c, { type: "note.added", entity: { type: "note", id: body.id } }),
    ]);
    return c.json({ id: body.id, by: actorFromAuth(c.get("auth")), requestId: c.get("requestId"), kind: c.get("auth").kind }, 201);
  });
  notes.delete("/:id", async (c) => {
    await c.env.DB.prepare("DELETE FROM notes WHERE id = ?").bind(c.req.param("id")).run();
    return c.json({ deleted: true });
  });
  notes.post("/boom", () => {
    throw new Error("kaput");
  });
  const api = createRouteCaller({
    mount: (app) => app.route("/v1/notes", notes),
    writes: [
      ["POST", "/v1/notes"],
      ["POST", "/v1/notes/boom"],
    ],
  });
  const add = defineTool({
    name: "note_add",
    title: "Add a note",
    description: "Adds a note.",
    access: "write",
    input: z.object({ id: z.string(), text: z.string() }),
    run: (ctx, q) => api.write(ctx, "POST", "/v1/notes", q),
  });
  const addBig = defineTool({
    name: "note_add_big",
    title: "Add a big note",
    description: "Adds a note after a preview.",
    access: "write",
    input: z.object({ id: z.string(), text: z.string() }),
    confirm: { preview: async (ctx, q) => ({ wouldAdd: q.id, existing: ((await api.read(ctx, "/v1/notes")) as unknown[]).length }) },
    run: (ctx, q) => api.write(ctx, "POST", "/v1/notes", { id: q.id, text: q.text }),
  });
  const remove = defineTool({
    name: "note_remove",
    title: "Remove",
    description: "Tries a route that is not on the list.",
    access: "write",
    input: z.object({ id: z.string() }),
    run: (ctx, q) => api.write(ctx, "DELETE", `/v1/notes/${q.id}`),
  });
  const get = defineTool({
    name: "note",
    title: "One note",
    description: "Reads one note.",
    access: "read",
    input: z.object({ id: z.string() }),
    run: (ctx, q) => api.read(ctx, `/v1/notes/${encodeURIComponent(q.id)}`),
  });
  const boom = defineTool({
    name: "note_boom",
    title: "Boom",
    description: "Fails.",
    access: "write",
    input: z.object({}),
    run: (ctx) => api.write(ctx, "POST", "/v1/notes/boom", {}),
  });
  const ctx = { env, waitUntil: () => undefined };
  const rows = () => sql.prepare("SELECT type, actor_kind, actor_id, via, entity_id, correlation FROM events ORDER BY seq").all() as Record<string, unknown>[];
  const noteRows = () => sql.prepare("SELECT id FROM notes ORDER BY id").all().map((r) => r.id);
  return { api, sql, env, ctx, rows, noteRows, tools: [add, addBig, remove, get, boom] };
}

describe("pathMatches", () => {
  it("matches literal segments and one segment per :param", () => {
    expect(pathMatches("/v1/diary/:id", "/v1/diary/d_1")).toBe(true);
    expect(pathMatches("/v1/diary/:id", "/v1/diary/d_1/x")).toBe(false);
    expect(pathMatches("/v1/diary/:id", "/v1/diary")).toBe(false);
    expect(pathMatches("/v1/diary", "/v1/diary/")).toBe(true);
    expect(pathMatches("/v1/topics/:id/questions", "/v1/topics/t1/questions")).toBe(true);
    expect(pathMatches("/v1/topics/:id/questions", "/v1/topics/t1/refresh")).toBe(false);
  });
});

describe("createRouteCaller", () => {
  it("refuses bad allow list entries", () => {
    expect(() => createRouteCaller({ mount: () => undefined, writes: [["POST", "v1/x"]] })).toThrow(/must start/);
    expect(() => createRouteCaller({ mount: () => undefined, writes: [["GET" as "POST", "/v1/x"]] })).toThrow(/not a write/);
  });

  it("runs an allowed write as a service token whose actor is the MCP caller", async () => {
    const { tools, ctx, rows, noteRows } = setup();
    const reg = createToolRegistry({ tools, events });
    const res = await reg.call("note_add", { id: "n1", text: "hi" }, writer, ctx);
    expect(res).toMatchObject({ ok: true, data: { id: "n1", kind: "service", by: { kind: "agent", id: "mcp:Claude", via: "mcp" } } });
    const requestId = (res as { data: { requestId: string } }).data.requestId;
    expect(requestId).toMatch(/^mcp-[0-9A-Z]{26}$/);
    expect(noteRows()).toEqual(["n1"]);
    expect(rows()).toEqual([
      { type: "note.added", actor_kind: "agent", actor_id: "mcp:Claude", via: "mcp", entity_id: "n1", correlation: requestId },
      { type: "mcp.tool_called", actor_kind: "agent", actor_id: "mcp:Claude", via: "mcp", entity_id: null, correlation: null },
    ]);
  });

  it("never reaches a route that is not on the list", async () => {
    const { tools, ctx, noteRows, sql } = setup();
    sql.exec("INSERT INTO notes VALUES ('n1', 'keep')");
    const reg = createToolRegistry({ tools, events });
    expect(await reg.call("note_remove", { id: "n1" }, writer, ctx)).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(noteRows()).toEqual(["n1"]);
  });

  it("maps route answers to tool errors", async () => {
    const { tools, ctx, sql } = setup();
    const reg = createToolRegistry({ tools, events });
    expect(await reg.call("note", { id: "nope" }, writer, ctx)).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(await reg.call("note_add", { id: "", text: "" }, writer, ctx)).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(await reg.call("note_boom", {}, writer, ctx)).toMatchObject({ ok: false, error: { code: "internal" } });
    // The route's own error handler stored the crash.
    expect(sql.prepare("SELECT count(*) AS n FROM error_log").get()).toEqual({ n: 1 });
  });
});

describe("write switches", () => {
  it("are off unless MCP_WRITES is 1, reads stay on", async () => {
    const { tools, ctx, noteRows, sql } = setup({});
    sql.exec("INSERT INTO notes VALUES ('n1', 'keep')");
    const reg = createToolRegistry({ tools, events });
    expect(await reg.call("note_add", { id: "n2", text: "x" }, writer, ctx)).toMatchObject({ ok: false, error: { code: "disabled" } });
    expect(await reg.call("note", { id: "n1" }, writer, ctx)).toMatchObject({ ok: true, data: { id: "n1" } });
    expect(noteRows()).toEqual(["n1"]);
  });

  it("need the event log", () => {
    const { tools } = setup();
    expect(() => createToolRegistry({ tools })).toThrow(/event log/);
    expect(() => createToolRegistry({ tools: [tools[3]!] })).not.toThrow();
  });

  it("cap confirmed writes per hour; previews are not counted", async () => {
    const { tools, ctx, noteRows } = setup();
    const reg = createToolRegistry({ tools, events, writes: { perHour: 2 } });
    expect(await reg.call("note_add", { id: "a", text: "x" }, writer, ctx)).toMatchObject({ ok: true });
    expect(await reg.call("note_add_big", { id: "b", text: "x" }, writer, ctx)).toMatchObject({ ok: true, data: { done: false } });
    expect(await reg.call("note_add", { id: "c", text: "x" }, writer, ctx)).toMatchObject({ ok: true });
    expect(await reg.call("note_add", { id: "d", text: "x" }, writer, ctx)).toMatchObject({ ok: false, error: { code: "unavailable" } });
    expect(noteRows()).toEqual(["a", "c"]);
  });
});

describe("confirm", () => {
  it("previews without confirm: true and changes nothing, then does it", async () => {
    const { tools, ctx, rows, noteRows } = setup();
    const reg = createToolRegistry({ tools, events });
    const big = reg.list().find((t) => t.name === "note_add_big")!;
    expect(big.description).toMatch(/Asks first/);
    expect(big.inputSchema).toMatchObject({ properties: { confirm: { type: "boolean" } } });

    const preview = await reg.call("note_add_big", { id: "n1", text: "x" }, writer, ctx);
    expect(preview).toMatchObject({ ok: true, data: { done: false, preview: { wouldAdd: "n1", existing: 0 } } });
    expect(noteRows()).toEqual([]);
    expect(rows()).toEqual([]);

    expect(await reg.call("note_add_big", { id: "n1", text: "x", confirm: true }, writer, ctx)).toMatchObject({ ok: true, data: { id: "n1" } });
    expect(noteRows()).toEqual(["n1"]);
    expect(rows().map((r) => r.type)).toEqual(["note.added", "mcp.tool_called"]);
  });

  it("is only for write tools", () => {
    expect(() =>
      defineTool({ name: "r", title: "r", description: "r", access: "read", input: z.object({}), confirm: { preview: () => null }, run: () => null }),
    ).toThrow(/only write tools/);
  });
});

describe("audit: keys", () => {
  it("keeps argument text out of the mcp.tool_called event and marks the descriptors", async () => {
    const { tools, ctx, sql } = setup();
    const reg = createToolRegistry({ tools, events, audit: "keys" });
    expect(reg.list().find((t) => t.name === "note_add")).toMatchObject({ audit: "keys" });
    expect(await reg.call("note_add", { id: "n1", text: "lunch with Sam, moving to Lisbon" }, writer, ctx)).toMatchObject({ ok: true });
    const payload = JSON.parse((sql.prepare("SELECT payload FROM events WHERE type = 'mcp.tool_called'").get() as { payload: string }).payload);
    expect(payload).toEqual({ tool: "note_add", args: { id: "n1", text: "<redacted 32 chars>" } });
  });

  it("is per tool and defaults to full", async () => {
    const { tools, ctx, sql } = setup();
    const secret = defineTool({
      name: "note_secret",
      title: "Secret note",
      description: "Adds a note, audited by keys.",
      access: "write",
      audit: "keys",
      input: z.object({ id: z.string(), text: z.string() }),
      run: (c, q) => setup().api.write(c, "POST", "/v1/notes", q),
    });
    const reg = createToolRegistry({ tools: [...tools, secret], events });
    expect(reg.list().find((t) => t.name === "note_add")!.audit).toBeUndefined();
    expect(reg.list().find((t) => t.name === "note_secret")!.audit).toBe("keys");
    await reg.call("note_add", { id: "n1", text: "plain" }, writer, ctx);
    const payload = JSON.parse((sql.prepare("SELECT payload FROM events WHERE type = 'mcp.tool_called'").get() as { payload: string }).payload);
    expect(payload.args).toEqual({ id: "n1", text: "plain" });
  });
});

describe("platformTools.eventsSql", () => {
  it("false leaves out events_sql and sql_schema but keeps events_recent", () => {
    const names = (eventsSql?: boolean) =>
      createToolRegistry({ tools: [], platformTools: { events: true, eventsSql } })
        .list()
        .map((t) => t.name)
        .filter((n) => n.startsWith("events") || n === "sql_schema");
    expect(names()).toEqual(["events_recent", "events_sql", "sql_schema"]);
    expect(names(false)).toEqual(["events_recent"]);
  });
});
