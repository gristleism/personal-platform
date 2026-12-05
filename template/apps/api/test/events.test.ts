import { env, exports } from "cloudflare:workers";
import { McpToolResult, type McpAppEntrypoint, type McpCaller } from "@app/shared";
import { describe, expect, it } from "vitest";
import { events } from "../src/events";
import { call, mintToken } from "./helpers";

// The event log on real D1 (platform docs/event-log.md): the helpers, the
// platform's own events and the read-only SQL tool.
const db = env.DB;
const mcp = (exports as unknown as { McpEntrypoint: McpAppEntrypoint }).McpEntrypoint;
const caller: McpCaller = { userId: "github-1", clientId: "test", scopes: ["mcp:read"] };
const sql = async (query: string, params?: unknown[]) => McpToolResult.parse(await mcp.callTool("events_sql", { sql: query, params }, caller));
const owner = { kind: "human" as const, id: "owner", via: "app" as const };

describe("event log", () => {
  it("records a token mint with the owner as actor and never the token", async () => {
    const { token } = await mintToken("device");
    const res = await call("/v1/auth/tokens", { method: "POST", token, json: { name: "agent", kind: "service" } });
    const minted = (await res.json()) as { id: string; token: string };
    const row = await db.prepare("SELECT * FROM events WHERE type = 'token.minted' AND entity_id = ?").bind(minted.id).first<Record<string, unknown>>();
    expect(row).toMatchObject({ actor_kind: "human", actor_id: "owner", entity_type: "token" });
    expect(JSON.stringify(row)).not.toContain(minted.token);
  });

  it("writes in the change's batch, rolls back with it and never updates", async () => {
    await db.batch([events.statement(db, env, owner, { id: "ev-ok", type: "demo.done" })]);
    await expect(db.batch([events.statement(db, env, owner, { id: "ev-rolled", type: "demo.done" }), db.prepare("INSERT INTO nowhere VALUES (1)")])).rejects.toThrow();
    const ids = await db.prepare("SELECT id FROM events WHERE id LIKE 'ev-%'").all<{ id: string }>();
    expect(ids.results.map((r) => r.id)).toEqual(["ev-ok"]);
    await expect(db.prepare("UPDATE events SET type = 'x.y' WHERE id = 'ev-ok'").run()).rejects.toThrow(/append-only/);
  });

  it("purges with a count of what went", async () => {
    for (const id of ["p1", "p2"]) await events.statement(db, env, owner, { id, type: "demo.purgeable", entity: { type: "demo", id: "gone" } }).run();
    await db.batch(events.purge(db, env, { kind: "system", id: "test", via: "cron" }, { sql: "entity_id = ?", params: ["gone"] }, "test"));
    const purged = await db.prepare("SELECT payload FROM events WHERE type = 'events.purged' ORDER BY seq DESC").first<{ payload: string }>();
    expect(JSON.parse(purged!.payload)).toEqual({ reason: "test", deleted: 2 });
  });

  it("answers read-only SQL and refuses writes and secret tables", async () => {
    await events.statement(db, env, owner, { type: "demo.sql", payload: { n: 7 } }).run();
    expect(await sql("SELECT json_extract(payload, '$.n') AS n FROM events WHERE type = ?", ["demo.sql"])).toMatchObject({ ok: true, data: { rows: [{ n: 7 }] } });
    expect(await sql("WITH x AS (SELECT 1 AS a) SELECT a FROM x")).toMatchObject({ ok: true, data: { rows: [{ a: 1 }] } });
    for (const q of ["DELETE FROM events", "SELECT 1; DELETE FROM events", "SELECT * FROM api_tokens", "SELECT * FROM sqlite_master"]) {
      expect(await sql(q), q).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    }
    // The wrapper alone keeps writes out, even without the check.
    await expect(db.prepare("SELECT * FROM (\nDELETE FROM events RETURNING *\n) LIMIT 1").all()).rejects.toThrow();
    expect((await db.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'demo.sql'").first<{ n: number }>())!.n).toBe(1);
  });
});
