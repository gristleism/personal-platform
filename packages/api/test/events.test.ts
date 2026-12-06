import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { EVENT_PAYLOAD_MAX_BYTES, EventsSqlResult, type EventActor, type McpCaller } from "@platform/contracts";
import {
  actorFromAuth,
  checkReadOnlySql,
  createEventLog,
  createJobRoutes,
  createTokenAuth,
  createToolRegistry,
  defineTool,
  errorHandler,
  recentEvents,
  runReadOnlySql,
  sqlSchema,
  ulid,
  type PlatformBindings,
  type PlatformEnv,
} from "../src";
import { sqliteD1 } from "./sqliteD1";

const owner: EventActor = { kind: "human", id: "owner", via: "app" };
const cron: EventActor = { kind: "system", id: "cron:*/5", via: "cron" };

function setup(timeZone?: string) {
  const { db, sql } = sqliteD1();
  const env = { DB: db, ENVIRONMENT: "test", GIT_SHA: "abc", ...(timeZone ? { TIME_ZONE: timeZone } : {}) } as PlatformBindings;
  const events = createEventLog({ app: "demo" });
  const rows = () => sql.prepare("SELECT * FROM events ORDER BY seq").all() as Record<string, unknown>[];
  return { db, sql, env, events, rows };
}

describe("ulid", () => {
  it("is 26 Crockford characters and sorts by time", () => {
    const a = ulid(1_700_000_000_000);
    const b = ulid(1_700_000_000_001);
    expect(a).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(a < b).toBe(true);
  });
});

describe("actorFromAuth", () => {
  it("maps token kinds to actors", () => {
    expect(actorFromAuth({ tokenId: "t", kind: "device" })).toEqual(owner);
    expect(actorFromAuth({ tokenId: null, kind: "setup" })).toEqual({ kind: "human", id: "owner", via: "api" });
    expect(actorFromAuth({ tokenId: "t", tokenName: "Mac mini", kind: "worker" })).toEqual({ kind: "agent", id: "worker:Mac mini", via: "worker" });
    expect(actorFromAuth({ tokenId: "t9", kind: "service" })).toEqual({ kind: "agent", id: "service:t9", via: "api" });
  });
});

describe("createEventLog", () => {
  it("refuses a bad app id", () => {
    expect(() => createEventLog({ app: "Bad App" })).toThrow(/app id/);
  });

  it("writes a row with the actor, entity, payload and the owner's local date", async () => {
    const { db, env, events, rows } = setup("America/New_York");
    const now = Date.parse("2026-12-05T03:00:00Z"); // 10 PM on the 4th in New York
    await db.batch([
      events.statement(db, env, owner, { type: "item.paused", entity: { type: "item", id: "i1" }, payload: { reason: "too much" } }, { now, correlation: "req-1" }),
    ]);
    expect(rows()).toEqual([
      expect.objectContaining({
        seq: 1,
        app: "demo",
        type: "item.paused",
        actor_kind: "human",
        actor_id: "owner",
        via: "app",
        entity_type: "item",
        entity_id: "i1",
        payload: '{"reason":"too much"}',
        occurred_at: "2026-12-05T03:00:00.000Z",
        recorded_at: "2026-12-05T03:00:00.000Z",
        local_date: "2026-12-04",
        correlation: "req-1",
        caused_by: null,
        v: 1,
      }),
    ]);
  });

  it("uses UTC without a time zone, caps future times and keeps the phone's past time", async () => {
    const { db, env, events, rows } = setup();
    const now = Date.parse("2026-12-05T03:00:00Z");
    await events.statement(db, env, owner, { type: "a.b", occurredAt: "2026-12-06T00:00:00Z" }, { now }).run();
    await events.statement(db, env, owner, { type: "a.c", occurredAt: "2026-12-01T10:00:00-05:00" }, { now }).run();
    const [future, past] = rows();
    expect(future!.occurred_at).toBe("2026-12-05T03:05:00.000Z");
    expect(future!.local_date).toBe("2026-12-05");
    expect(past!.occurred_at).toBe("2026-12-01T15:00:00.000Z");
  });

  it("writes a given id once", async () => {
    const { db, env, events, rows } = setup();
    for (let i = 0; i < 2; i++) await events.statement(db, env, owner, { id: "ev-1", type: "a.b" }).run();
    expect(rows()).toHaveLength(1);
  });

  it("replaces a payload over the cap with a marker", async () => {
    const { db, env, events, rows } = setup();
    await events.statement(db, env, owner, { type: "a.b", payload: { text: "x".repeat(EVENT_PAYLOAD_MAX_BYTES) } }).run();
    expect(JSON.parse(rows()[0]!.payload as string)).toEqual({ truncated: true, bytes: EVENT_PAYLOAD_MAX_BYTES + 11 });
  });

  it("refuses bad input", () => {
    const { db, env, events } = setup();
    expect(() => events.statement(db, env, owner, { type: "Paused" })).toThrow();
    expect(() => events.statement(db, env, { ...owner, kind: "robot" as never }, { type: "a.b" })).toThrow();
  });

  it("rolls back with the change it describes", async () => {
    const { db, env, events, rows } = setup();
    await expect(
      db.batch([events.statement(db, env, owner, { type: "a.b" }), db.prepare("INSERT INTO nowhere VALUES (1)")]),
    ).rejects.toThrow();
    expect(rows()).toHaveLength(0);
  });

  it("never updates a row", async () => {
    const { db, sql, env, events } = setup();
    await events.statement(db, env, owner, { type: "a.b" }).run();
    expect(() => sql.exec("UPDATE events SET type = 'x.y'")).toThrow(/append-only/);
  });

  it("purges with a record of how many and why", async () => {
    const { db, env, events, rows } = setup();
    for (const id of ["t1", "t1", "t2"]) await events.statement(db, env, owner, { type: "topic.opened", entity: { type: "topic", id } }).run();
    await db.batch(events.purge(db, env, cron, { sql: "entity_type = 'topic' AND entity_id = ?", params: ["t1"] }, "topic t1 purged"));
    const left = rows();
    expect(left.map((r) => r.type)).toEqual(["topic.opened", "events.purged"]);
    expect(JSON.parse(left[1]!.payload as string)).toEqual({ reason: "topic t1 purged", deleted: 2 });
    expect(left[1]!.actor_kind).toBe("system");
  });
});

describe("recentEvents", () => {
  it("filters, pages forward by seq and returns newest first otherwise", async () => {
    const { db, env, events } = setup();
    const t = Date.parse("2026-12-05T12:00:00Z");
    const write = (type: string, minute: number, actor = owner) =>
      events.statement(db, env, actor, { type, entity: { type: "job", id: type }, payload: { n: minute } }, { now: t + minute * 60_000 }).run();
    await write("job.enqueued", 0);
    await write("job.claimed", 1, { kind: "agent", id: "worker:w1", via: "worker" });
    await write("item.paused", 2);

    const newest = await recentEvents(db, { limit: 10 });
    expect(newest.events.map((e) => e.type)).toEqual(["item.paused", "job.claimed", "job.enqueued"]);
    expect(newest.events[0]!.payload).toEqual({ n: 2 });

    expect((await recentEvents(db, { type: "job.*", limit: 10 })).events).toHaveLength(2);
    expect((await recentEvents(db, { actorKind: "agent", limit: 10 })).events.map((e) => e.actorId)).toEqual(["worker:w1"]);
    expect((await recentEvents(db, { since: "2026-12-05T12:01:00Z", limit: 10 })).events).toHaveLength(2);

    const page1 = await recentEvents(db, { afterSeq: 0, limit: 2 });
    expect(page1.events.map((e) => e.seq)).toEqual([1, 2]);
    const page2 = await recentEvents(db, { afterSeq: page1.nextSeq!, limit: 2 });
    expect(page2.events.map((e) => e.seq)).toEqual([3]);
    const page3 = await recentEvents(db, { afterSeq: page2.nextSeq!, limit: 2 });
    expect(page3).toEqual({ events: [], nextSeq: 3 });
  });
});

describe("read-only SQL", () => {
  it("accepts queries", () => {
    for (const q of [
      "SELECT * FROM events",
      "select type, count(*) from events group by type;",
      "WITH x AS (SELECT 1 AS a) SELECT a FROM x",
      "SELECT 'a;b' AS s -- trailing ; comment\n",
      "SELECT * FROM jobs WHERE id IN (SELECT entity_id FROM events)",
      "/* note */ SELECT \"type\" FROM events",
      "SELECT * FROM pragma_table_info('events')",
    ]) {
      expect(checkReadOnlySql(q), q).toMatchObject({ ok: true });
    }
  });

  it("refuses anything else", () => {
    for (const q of [
      "DELETE FROM events",
      "UPDATE jobs SET status = 'done'",
      "INSERT INTO events (id) VALUES ('x') RETURNING *",
      "SELECT 1; DELETE FROM jobs",
      "SELECT 1) UNION SELECT (1",
      "SELECT (1",
      "PRAGMA table_info(events)",
      "DROP TABLE events",
      "ATTACH DATABASE 'x' AS y",
      "SELECT * FROM api_tokens",
      "SELECT * FROM \"API_TOKENS\"",
      "SELECT * FROM 'owner_identities'",
      "SELECT * FROM [device_pairings]",
      "SELECT * FROM sqlite_master",
      "SELECT * FROM _cf_KV",
      "SELECT 'unclosed",
      "SELECT 1 /* open",
      "",
    ]) {
      expect(checkReadOnlySql(q), q).toMatchObject({ ok: false });
    }
  });

  it("cannot write even when a statement slips past the check", async () => {
    const { db, sql } = setup();
    sql.exec("CREATE TABLE notes (id TEXT)");
    sql.exec("INSERT INTO notes VALUES ('a')");
    // Run the wrapper directly with writes inside: SQLite refuses each.
    for (const w of ["DELETE FROM notes", "INSERT INTO notes VALUES ('b') RETURNING *", "UPDATE notes SET id = 'z' RETURNING *", "DROP TABLE notes"]) {
      await expect(db.prepare(`SELECT * FROM (\n${w}\n) LIMIT ?`).bind(5).all()).rejects.toThrow();
    }
    expect(sql.prepare("SELECT id FROM notes").all()).toEqual([{ id: "a" }]);
  });

  it("returns rows with params, columns and truncation", async () => {
    const { db, env, events } = setup();
    for (const t of ["a.b", "a.b", "a.c"]) await events.statement(db, env, owner, { type: t }).run();
    const all = EventsSqlResult.parse(await runReadOnlySql(db, { sql: "SELECT type FROM events WHERE type = ?", params: ["a.b"], limit: 10 }));
    expect(all).toEqual({ columns: ["type"], rows: [{ type: "a.b" }, { type: "a.b" }], truncated: false, rowsRead: null });
    const cut = await runReadOnlySql(db, { sql: "SELECT seq FROM events ORDER BY seq", limit: 2 });
    expect(cut).toMatchObject({ rows: [{ seq: 1 }, { seq: 2 }], truncated: true });
    await expect(runReadOnlySql(db, { sql: "DELETE FROM events", limit: 2 })).rejects.toThrow(/SELECT or WITH/);
  });

  it("describes the schema without the secret tables", async () => {
    const { db, env, events } = setup();
    await events.statement(db, env, owner, { type: "a.b" }).run();
    const schema = await sqlSchema(db);
    const names = schema.tables.map((t) => t.name);
    expect(names).toContain("events");
    expect(names).toContain("jobs");
    expect(names).not.toContain("api_tokens");
    expect(names).not.toContain("device_pairings");
    expect(names).not.toContain("owner_identities");
    expect(names.some((n) => n.startsWith("sqlite_"))).toBe(false);
    expect(schema.tables.find((t) => t.name === "events")!.columns).toContain("payload TEXT");
    expect(schema.eventTypes).toEqual([{ type: "a.b", count: 1, last: expect.any(String) }]);
  });
});

describe("platform routes record events", () => {
  it("records job enqueue, claim, complete and fail with the worker as actor", async () => {
    const { db, env, events, rows } = setup();
    const { jobRoutes, workerRoutes } = createJobRoutes({ events });
    const app = new Hono<PlatformEnv>();
    app.use("/v1/*", async (c, next) => {
      c.set("requestId", "req-9");
      c.set("auth", { tokenId: "t", tokenName: "Mac mini", kind: (c.req.header("x-kind") ?? "device") as never });
      return next();
    });
    app.route("/v1/jobs", jobRoutes);
    app.route("/v1/worker/jobs", workerRoutes);
    app.onError(errorHandler);
    const call = async (path: string, json: unknown, kind = "device") =>
      (await app.request(path, { method: "POST", headers: { "x-kind": kind, "content-type": "application/json" }, body: JSON.stringify(json) }, env)).json() as Promise<{
        id: string;
        job: { id: string } | null;
      }>;
    const a = await call("/v1/jobs", { type: "summarise" });
    const b = await call("/v1/jobs", { type: "summarise" });
    await call("/v1/worker/jobs/claim", { types: ["summarise"], workerId: "w1" }, "worker");
    await call(`/v1/worker/jobs/${a.id}/complete`, { workerId: "w1", output: {} }, "worker");
    await call("/v1/worker/jobs/claim", { types: ["summarise"], workerId: "w1" }, "worker");
    await call(`/v1/worker/jobs/${b.id}/fail`, { workerId: "w1", error: "boom" }, "worker");
    const got = rows().map((r) => [r.type, r.actor_kind, r.actor_id, r.entity_id]);
    expect(got).toEqual([
      ["job.enqueued", "human", "owner", a.id],
      ["job.enqueued", "human", "owner", b.id],
      ["job.claimed", "agent", "worker:w1", a.id],
      ["job.completed", "agent", "worker:w1", a.id],
      ["job.claimed", "agent", "worker:w1", b.id],
      ["job.failed", "agent", "worker:w1", b.id],
    ]);
    expect(JSON.parse(rows()[5]!.payload as string)).toMatchObject({ jobType: "summarise", error: "boom", retry: false });
    expect(rows()[0]!.correlation).toBe("req-9");
    void db;
  });

  it("records token mints and revokes without the token", async () => {
    const { env, events, rows } = setup();
    const auth = createTokenAuth({ prefix: "demo", kinds: { device: "dev", service: "svc" }, events });
    const app = new Hono<PlatformEnv>();
    app.use("/v1/*", async (c, next) => {
      c.set("requestId", "req-1");
      c.set("auth", { tokenId: "t", kind: "device" });
      return next();
    });
    app.route("/v1/auth", auth.routes);
    const res = await app.request(
      "/v1/auth/tokens",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Claude", kind: "service" }) },
      env,
    );
    const minted = (await res.json()) as { id: string; token: string };
    await app.request(`/v1/auth/tokens/${minted.id}`, { method: "DELETE" }, env);
    const got = rows();
    expect(got.map((r) => [r.type, r.entity_id, r.actor_id])).toEqual([
      ["token.minted", minted.id, "owner"],
      ["token.revoked", minted.id, "owner"],
    ]);
    expect(JSON.parse(got[0]!.payload as string)).toEqual({ kind: "service", name: "Claude", method: "api" });
    expect(JSON.stringify(got)).not.toContain(minted.token);
  });
});

describe("MCP event tools", () => {
  const writer: McpCaller = { userId: "github-1", clientId: "https://claude.ai/x", clientName: "Claude", scopes: ["mcp:read", "mcp:write"] };

  it("offers the event tools, refuses writes through SQL and records write tools", async () => {
    const { env, events, rows } = setup();
    const add = defineTool({
      name: "note_add",
      title: "Add",
      description: "Adds.",
      access: "write",
      input: z.object({ text: z.string() }),
      run: async (ctx, q) => {
        await ctx.events!.statement(ctx.env.DB, ctx.env, ctx.actor, { type: "note.added", payload: { text: q.text } }).run();
        return { ok: true };
      },
    });
    const reg = createToolRegistry({ tools: [add], platformTools: { events: true }, events });
    expect(reg.list().map((t) => t.name)).toEqual(["status", "errors", "events_recent", "events_sql", "sql_schema", "note_add"]);
    const ctx = { env: { ...env, MCP_WRITES: "1" } as PlatformBindings, waitUntil: () => undefined };

    const wrote = await reg.call("note_add", { text: "x".repeat(300) }, writer, ctx);
    expect(wrote.ok).toBe(true);
    expect(rows().map((r) => [r.type, r.actor_kind, r.actor_id, r.via])).toEqual([
      ["note.added", "agent", "mcp:Claude", "mcp"],
      ["mcp.tool_called", "agent", "mcp:Claude", "mcp"],
    ]);
    expect(JSON.parse(rows()[1]!.payload as string).args.text).toHaveLength(201);

    const q = await reg.call("events_sql", { sql: "SELECT type FROM events ORDER BY seq" }, writer, ctx);
    expect(q).toMatchObject({ ok: true, data: { rows: [{ type: "note.added" }, { type: "mcp.tool_called" }] } });
    expect(await reg.call("events_sql", { sql: "DELETE FROM events" }, writer, ctx)).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(await reg.call("events_sql", { sql: "SELECT nope FROM events" }, writer, ctx)).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(await reg.call("events_recent", { type: "note.*" }, writer, ctx)).toMatchObject({ ok: true, data: { events: [{ type: "note.added" }] } });
    expect(await reg.call("sql_schema", {}, writer, ctx)).toMatchObject({ ok: true });
    expect(rows()).toHaveLength(2);
  });
});
