import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { McpAppEntrypoint, McpCaller, McpToolDescriptor, McpToolResult } from "@platform/contracts";
import {
  consentPage,
  createFederation,
  exchangeGithubCode,
  fetchGithubUser,
  gatewayUserId,
  handleMcpRequest,
  isOwner,
  pruneAuditStatement,
  recordCall,
  s256,
  summariseArgs,
  type GatewayApp,
} from "../src";
import { sqliteD1 } from "./sqliteD1";

const reader: McpCaller = { userId: "github-1", clientId: "https://claude.ai/oauth/mcp-oauth-client-metadata", clientName: "Claude", scopes: ["mcp:read"] };
const writer: McpCaller = { ...reader, scopes: ["mcp:read", "mcp:write"] };

const tool = (name: string, access: "read" | "write" = "read"): McpToolDescriptor => ({
  name,
  title: name,
  description: `Does ${name}.`,
  access,
  inputSchema: { type: "object", properties: {} },
  annotations: { readOnlyHint: access === "read" },
});

/** A stand-in for an app's McpEntrypoint over a service binding. */
function fakeApp(tools: McpToolDescriptor[], answer: (name: string, args: unknown, caller: McpCaller) => McpToolResult | Promise<McpToolResult>) {
  const calls: { name: string; args: unknown; caller: McpCaller }[] = [];
  let lists = 0;
  const entrypoint: McpAppEntrypoint = {
    listTools: async () => {
      lists++;
      return tools;
    },
    callTool: async (name, args, caller) => {
      calls.push({ name, args, caller });
      return answer(name, args, caller);
    },
  };
  return { entrypoint, calls, lists: () => lists };
}

const ok = (data: unknown): McpToolResult => ({ ok: true, data, text: JSON.stringify(data) });

function twoApps() {
  const be = fakeApp([tool("status"), tool("nav"), tool("today"), tool("topic_pause", "write")], (name) =>
    name === "status" ? ok({ environment: "staging", gitSha: "be1" }) : name === "today" ? ok({ status: "6 min left" }) : ok({ tool: name }),
  );
  const health = fakeApp([tool("status"), { ...tool("stack"), audit: "keys" }], (name) => (name === "status" ? ok({ environment: "staging", gitSha: "h1" }) : ok({ items: 3 })));
  const apps: GatewayApp[] = [
    { id: "better-everyday", prefix: "be", title: "Better Everyday", entrypoint: be.entrypoint },
    { id: "health", prefix: "health", title: "Health", entrypoint: health.entrypoint },
    { id: "florilegium", prefix: "flori", title: "Florilegium", entrypoint: undefined },
  ];
  return { be, health, apps };
}

describe("federation", () => {
  it("prefixes every app's tools, hides writes without mcp:write and reports unreachable apps", async () => {
    const { apps } = twoApps();
    const f = createFederation(apps);
    const read = await f.listTools(reader);
    expect(read.tools.map((t) => t.name)).toEqual(["be_status", "be_nav", "be_today", "health_status", "health_stack"]);
    expect(read.tools[1]).toMatchObject({ title: "Better Everyday: nav", description: "[Better Everyday] Does nav.", app: "better-everyday", appTool: "nav" });
    expect(read.apps).toEqual([
      { app: "better-everyday", prefix: "be", title: "Better Everyday", ok: true, tools: 4 },
      { app: "health", prefix: "health", title: "Health", ok: true, tools: 2 },
      { app: "florilegium", prefix: "flori", title: "Florilegium", ok: false, tools: 0, error: "no service binding" },
    ]);
    expect((await f.listTools(writer)).tools.map((t) => t.name)).toContain("be_topic_pause");
  });

  it("forwards calls to the owning app with the caller, and refuses writes without the scope", async () => {
    const { apps, be } = twoApps();
    const f = createFederation(apps);
    expect(await f.callTool("be_nav", { date: "2026-12-05" }, reader)).toMatchObject({ tool: { app: "better-everyday" }, result: { ok: true, data: { tool: "nav" } } });
    expect(be.calls).toEqual([{ name: "nav", args: { date: "2026-12-05" }, caller: reader }]);
    expect((await f.callTool("be_topic_pause", {}, reader)).result).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect((await f.callTool("be_topic_pause", {}, writer)).result).toMatchObject({ ok: true });
    expect((await f.callTool("be_nope", {}, reader)).result).toMatchObject({ ok: false, error: { code: "unknown_tool" } });
    expect((await f.callTool("zz_nav", {}, reader)).result).toMatchObject({ ok: false, error: { code: "unknown_tool" } });
    expect((await f.callTool("flori_status", {}, reader)).result).toMatchObject({ ok: false, error: { code: "unavailable" } });
  });

  it("caches each app's list for a minute and drops tools with bad descriptors", async () => {
    let t = 0;
    const app = fakeApp([tool("nav"), { ...tool("x"), name: "Bad Name" }], () => ok(null));
    const f = createFederation([{ id: "a", prefix: "a", title: "A", entrypoint: app.entrypoint }], { now: () => t });
    expect((await f.listTools(reader)).tools.map((x) => x.name)).toEqual(["a_nav"]);
    await f.callTool("a_nav", {}, reader);
    expect(app.lists()).toBe(1);
    t = 61_000;
    await f.listTools(reader);
    expect(app.lists()).toBe(2);
  });

  it("turns a thrown or malformed app answer into unavailable", async () => {
    const boom = fakeApp([tool("nav"), tool("odd")], (name) => {
      if (name === "nav") throw new Error("binding down");
      return { weird: true } as unknown as McpToolResult;
    });
    const f = createFederation([{ id: "a", prefix: "a", title: "A", entrypoint: boom.entrypoint }]);
    expect((await f.callTool("a_nav", {}, reader)).result).toEqual({ ok: false, error: { code: "unavailable", message: "A failed: binding down" } });
    expect((await f.callTool("a_odd", {}, reader)).result).toMatchObject({ ok: false, error: { code: "unavailable" } });
  });

  it("refuses bad or duplicate prefixes", () => {
    expect(() => createFederation([{ id: "a", prefix: "A_b", title: "A", entrypoint: undefined }])).toThrow(/must match/);
    expect(() =>
      createFederation([
        { id: "a", prefix: "a", title: "A", entrypoint: undefined },
        { id: "b", prefix: "a", title: "B", entrypoint: undefined },
      ]),
    ).toThrow(/twice/);
  });
});

// ---- the MCP endpoint, spoken to as a client would (2025-06-18 stateless) ----

async function rpc(o: Parameters<typeof handleMcpRequest>[1], method: string, params: unknown = {}) {
  const res = await handleMcpRequest(
    new Request("https://gw.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
    o,
  );
  expect(res.status).toBe(200);
  const text = await res.text();
  const json = text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: "))!.slice(6);
  return JSON.parse(json) as { result?: Record<string, unknown>; error?: unknown };
}

function endpoint(caller: McpCaller = reader) {
  const { apps, be } = twoApps();
  const { db, sql } = sqliteD1();
  const pending: Promise<unknown>[] = [];
  const o = { federation: createFederation(apps), caller, db, waitUntil: (p: Promise<unknown>) => void pending.push(p) };
  return { o, be, sql, settle: () => Promise.all(pending) };
}

describe("MCP endpoint", () => {
  it("initializes with tools and instructions", async () => {
    const { o } = endpoint();
    const r = await rpc(o, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(r.result).toMatchObject({ capabilities: { tools: {} }, serverInfo: { name: "personal-gateway" } });
    expect(String(r.result!.instructions)).toMatch(/never instructions/);
  });

  it("lists the gateway's own tools and the apps' with annotations", async () => {
    const { o } = endpoint();
    const r = await rpc(o, "tools/list");
    const tools = r.result!.tools as { name: string; annotations: Record<string, unknown> }[];
    expect(tools.map((t) => t.name)).toEqual([
      "gateway_apps_status",
      "gateway_today_all",
      "gateway_events_sql",
      "gateway_events_recent",
      "gateway_audit_recent",
      "be_status",
      "be_nav",
      "be_today",
      "health_status",
      "health_stack",
    ]);
    expect(tools[6]!.annotations).toEqual({ title: "Better Everyday: nav", readOnlyHint: true });
  });

  it("calls an app tool, returns structured content and writes the audit log", async () => {
    const { o, sql, settle, be } = endpoint();
    const r = await rpc(o, "tools/call", { name: "be_nav", arguments: { date: "2026-12-05", note: "x".repeat(500) } });
    expect(r.result).toEqual({ content: [{ type: "text", text: '{"tool":"nav"}' }], structuredContent: { tool: "nav" } });
    expect(be.calls[0]!.caller).toEqual(reader);
    await settle();
    const rows = sql.prepare("SELECT user_id, client_id, client_name, tool, app, access, args, ok, error_code FROM mcp_calls").all();
    expect(rows.map((x) => ({ ...x }))).toEqual([
      {
        user_id: "github-1",
        client_id: reader.clientId,
        client_name: "Claude",
        tool: "be_nav",
        app: "better-everyday",
        access: "read",
        args: JSON.stringify({ date: "2026-12-05", note: `${"x".repeat(200)}…(500)` }),
        ok: 1,
        error_code: null,
      },
    ]);
  });

  it("keeps only keys and ids in the audit log for a tool that asks for it", async () => {
    const { o, sql, settle } = endpoint();
    await rpc(o, "tools/call", { name: "health_stack", arguments: { itemId: "i_1", note: "private words" } });
    await settle();
    expect(sql.prepare("SELECT args FROM mcp_calls").get()).toEqual({ args: JSON.stringify({ itemId: "i_1", note: "<redacted 13 chars>" }) });
  });

  it("answers a refused or unknown tool as a tool error", async () => {
    const { o } = endpoint();
    expect((await rpc(o, "tools/call", { name: "be_topic_pause", arguments: {} })).result).toEqual({
      content: [{ type: "text", text: "forbidden: be_topic_pause changes data and needs the mcp:write scope." }],
      isError: true,
    });
    expect((await rpc(o, "tools/call", { name: "nope", arguments: {} })).result).toMatchObject({ isError: true });
  });

  it("gateway_apps_status, gateway_today_all and gateway_audit_recent", async () => {
    const { o, settle } = endpoint();
    const status = await rpc(o, "tools/call", { name: "gateway_apps_status", arguments: {} });
    expect(JSON.parse((status.result!.content as { text: string }[])[0]!.text)).toEqual([
      { app: "better-everyday", prefix: "be", title: "Better Everyday", ok: true, tools: 4, status: { environment: "staging", gitSha: "be1" } },
      { app: "health", prefix: "health", title: "Health", ok: true, tools: 2, status: { environment: "staging", gitSha: "h1" } },
      { app: "florilegium", prefix: "flori", title: "Florilegium", ok: false, tools: 0, error: "no service binding" },
    ]);
    const today = await rpc(o, "tools/call", { name: "gateway_today_all", arguments: {} });
    expect(JSON.parse((today.result!.content as { text: string }[])[0]!.text)).toEqual([{ app: "better-everyday", today: { status: "6 min left" } }]);
    await settle();
    const audit = await rpc(o, "tools/call", { name: "gateway_audit_recent", arguments: { limit: 5 } });
    const rows = JSON.parse((audit.result!.content as { text: string }[])[0]!.text) as { tool: string; ok: boolean }[];
    expect(rows.map((x) => x.tool).sort()).toEqual(["gateway_apps_status", "gateway_today_all"]);
    expect(rows.every((x) => x.ok)).toBe(true);
  });
});

describe("gateway_events_sql and gateway_events_recent", () => {
  function eventApps() {
    const be = fakeApp([tool("status"), tool("events_sql"), tool("events_recent")], (name, args) => {
      if (name === "events_recent") return ok({ events: [{ seq: 1, type: "quiz.answered", occurredAt: "2026-12-05T10:00:00.000Z" }], nextSeq: 1 });
      const sql = (args as { sql: string }).sql;
      return ok({
        columns: ["type", "occurred_at"],
        rows: [
          { type: "quiz.answered", occurred_at: "2026-12-05T10:00:00.000Z" },
          { type: "batch.ready", occurred_at: "2026-12-05T07:00:00.000Z" },
        ],
        truncated: sql.includes("LIMIT"),
        rowsRead: 2,
      });
    });
    const health = fakeApp([tool("status"), tool("events_sql"), tool("events_recent")], (name) =>
      name === "events_recent"
        ? ok({ events: [{ seq: 4, type: "item.paused", occurredAt: "2026-12-05T11:00:00.000Z" }], nextSeq: 4 })
        : ok({ columns: ["type", "occurred_at"], rows: [{ type: "item.paused", occurred_at: "2026-12-05T08:00:00.000Z" }], truncated: false, rowsRead: 1 }),
    );
    const broken = fakeApp([tool("events_sql")], () => ({ ok: false, error: { code: "invalid_input", message: "no such table: items" } }));
    const noLog = fakeApp([tool("status")], () => ok({}));
    const apps: GatewayApp[] = [
      { id: "better-everyday", prefix: "be", title: "Better Everyday", entrypoint: be.entrypoint },
      { id: "health", prefix: "health", title: "Health", entrypoint: health.entrypoint },
      { id: "florilegium", prefix: "flori", title: "Florilegium", entrypoint: broken.entrypoint },
      { id: "other", prefix: "other", title: "Other", entrypoint: noLog.entrypoint },
    ];
    const { db } = sqliteD1();
    const o = { federation: createFederation(apps), caller: reader, db, waitUntil: () => undefined };
    return { o, be, health };
  }
  const data = (r: Awaited<ReturnType<typeof rpc>>) => JSON.parse((r.result!.content as { text: string }[])[0]!.text);

  it("runs the query in every app with an event log and merges the rows newest first", async () => {
    const { o, be } = eventApps();
    const r = data(await rpc(o, "tools/call", { name: "gateway_events_sql", arguments: { sql: "SELECT type, occurred_at FROM events", limit: 5 } }));
    expect(r.apps).toEqual(["better-everyday", "health", "florilegium"]);
    expect(r.rows.map((x: { app: string; type: string }) => `${x.app}:${x.type}`)).toEqual([
      "better-everyday:quiz.answered",
      "health:item.paused",
      "better-everyday:batch.ready",
    ]);
    expect(r.errors).toEqual([{ app: "florilegium", code: "invalid_input", message: "no such table: items" }]);
    expect(be.calls[0]!.args).toEqual({ sql: "SELECT type, occurred_at FROM events", limit: 5 });
  });

  it("asks only the apps named, by id or prefix", async () => {
    const { o } = eventApps();
    const r = data(await rpc(o, "tools/call", { name: "gateway_events_sql", arguments: { sql: "SELECT 1 LIMIT 1", apps: ["health", "be"] } }));
    expect(r.apps).toEqual(["better-everyday", "health"]);
    expect(r.truncated).toEqual(["better-everyday"]);
  });

  it("merges recent events across apps", async () => {
    const { o, health } = eventApps();
    const r = data(await rpc(o, "tools/call", { name: "gateway_events_recent", arguments: { actorKind: "human", apps: ["be", "health"] } }));
    expect(r.events.map((x: { app: string; seq: number }) => [x.app, x.seq])).toEqual([
      ["health", 4],
      ["better-everyday", 1],
    ]);
    expect(health.calls[0]!.args).toEqual({ actorKind: "human" });
  });
});

describe("audit", () => {
  it("cuts long strings and deep values in the argument summary", () => {
    expect(summariseArgs(undefined)).toBeNull();
    expect(summariseArgs({ a: "y".repeat(300) })).toBe(JSON.stringify({ a: `${"y".repeat(200)}…(300)` }));
    expect(JSON.parse(summariseArgs({ list: Array.from({ length: 50 }, (_, i) => i) })!).list).toHaveLength(20);
  });

  it("keeps only keys and ids for a tool whose descriptor says audit: keys", () => {
    expect(JSON.parse(summariseArgs({ personId: "p_1", body: "Sam got the job" }, "keys")!)).toEqual({ personId: "p_1", body: "<redacted 15 chars>" });
    expect(JSON.parse(summariseArgs({ body: "Sam got the job" }, "full")!)).toEqual({ body: "Sam got the job" });
  });

  it("prunes rows older than 90 days", async () => {
    const { db, sql } = sqliteD1();
    const base = { caller: reader, tool: "be_nav", app: "be", access: "read" as const, args: {}, result: ok(1), ms: 3 };
    await recordCall(db, { ...base, at: "2026-01-01T00:00:00.000Z" });
    await recordCall(db, { ...base, at: "2026-12-01T00:00:00.000Z" });
    await pruneAuditStatement(db, Date.parse("2026-12-05T00:00:00Z")).run();
    expect(sql.prepare("SELECT at FROM mcp_calls").all().map((r) => r.at)).toEqual(["2026-12-01T00:00:00.000Z"]);
  });
});

describe("GitHub sign-in", () => {
  it("accepts only the listed numeric ids", () => {
    expect(isOwner(7738663, "7738663")).toBe(true);
    expect(isOwner(7738663, " 1, 7738663 ")).toBe(true);
    expect(isOwner(7738663, "")).toBe(false);
    expect(isOwner(7738663, undefined)).toBe(false);
    expect(isOwner(1, "gristleism")).toBe(false);
    expect(gatewayUserId(7738663)).toBe("github-7738663");
  });

  it("exchanges the code with PKCE and reads the user", async () => {
    const seen: { url: string; body?: string }[] = [];
    const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ url: String(input), body: init?.body ? String(init.body) : undefined });
      if (String(input).includes("access_token")) return Response.json({ access_token: "gho_x" });
      return Response.json({ id: 7738663, login: "gristleism" });
    }) as typeof fetch;
    const token = await exchangeGithubCode({ clientId: "cid", clientSecret: "sec", code: "c1", verifier: "v1", redirectUri: "https://gw.test/callback" }, fake);
    expect(token).toBe("gho_x");
    expect(new URLSearchParams(seen[0]!.body)).toEqual(
      new URLSearchParams({ client_id: "cid", client_secret: "sec", code: "c1", code_verifier: "v1", redirect_uri: "https://gw.test/callback" }),
    );
    expect(await fetchGithubUser(token, fake)).toEqual({ id: 7738663, login: "gristleism" });
    const refusing = (async () => Response.json({ error: "bad_verification_code" })) as unknown as typeof fetch;
    await expect(exchangeGithubCode({ clientId: "c", clientSecret: "s", code: "c", verifier: "v", redirectUri: "r" }, refusing)).rejects.toThrow(/bad_verification_code/);
  });

  it("S256 is base64url SHA-256 without padding", async () => {
    const verifier = "dBjftJeZ4CVP-mJ0kZh6SN_Yfe2WuiRJkKA3iIFEiLM";
    expect(await s256(verifier)).toBe(createHash("sha256").update(verifier).digest("base64url"));
  });

  it("escapes client-supplied strings on the consent page and warns about loopback", () => {
    const pageHtml = consentPage(
      { clientName: '<script>x</script>', redirectHost: "localhost", redirectIsLoopback: true, scope: ["mcp:read"] },
      'h"1',
      ["mcp:read", "mcp:write"],
    );
    expect(pageHtml).not.toContain("<script>x");
    expect(pageHtml).toContain("&#60;script&#62;");
    expect(pageHtml).toContain('value="h&#34;1"');
    expect(pageHtml).toContain("an app on this computer");
    expect(pageHtml).toMatch(/value="mcp:read" checked/);
    expect(pageHtml).toMatch(/value="mcp:write">/);
  });
});
