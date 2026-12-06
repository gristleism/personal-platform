/// <reference types="node" />
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { timingSafeEqual } from "node:crypto";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createEventLog } from "@platform/api";
import type { McpAppEntrypoint, McpCaller, McpToolDescriptor, McpToolResult, MemoryInput, MemoryOp } from "@platform/contracts";
import type { AgentQuery, JobContext } from "@platform/worker";
import {
  allowedTool,
  applyOne,
  applyRun,
  createFederation,
  createMemoryRoutes,
  enqueueMemoryRun,
  getMemory,
  memoryBrief,
  memoryChain,
  MemoryRefused,
  memoryTools,
  retractMemory,
  searchMemories,
  type MemoryAuthor,
  type WriteContext,
} from "../src";
import { createMemoryJob } from "../src/memoryWorker";
import { sqliteD1 } from "./sqliteD1";

// Workers' crypto.subtle.timingSafeEqual (token auth's setup-token check), which Node lacks.
(crypto.subtle as unknown as { timingSafeEqual: (a: ArrayBuffer, b: ArrayBuffer) => boolean }).timingSafeEqual ??= (a, b) =>
  timingSafeEqual(new Uint8Array(a), new Uint8Array(b));

const APPS = [
  { id: "better-everyday", prefix: "be", title: "Better Everyday" },
  { id: "health", prefix: "health", title: "Health", privateMemory: true },
];
const env = { TIME_ZONE: "America/New_York", ENVIRONMENT: "test", GIT_SHA: "t", OWNER_SETUP_TOKEN: "setup-secret" };
const events = createEventLog({ app: "gateway" });
const known = new Set(["ev1", "ev2", "ev3", "hev1"]);
const checker = async (_app: string, ids: string[]) => new Set(ids.filter((i) => known.has(i)));
const agentWho: MemoryAuthor = { author: "agent:job:j1", jobId: "j1", mayQuoteOwner: false };
const ownerWho: MemoryAuthor = { author: "owner", mayQuoteOwner: true };

function ctx(db: D1Database, who: MemoryAuthor, now = Date.parse("2026-12-06T09:00:00Z")): WriteContext {
  return {
    db,
    who,
    checkEvents: checker,
    now,
    event: (input) => events.statement(db, env as never, { kind: "agent", id: "worker:test", via: "worker" }, input),
  };
}

const fact = (text: string, extra: Partial<MemoryInput> = {}): MemoryInput => ({
  kind: "fact",
  text,
  apps: ["health"],
  subject: { app: "health", type: "item", id: "itm_1" },
  validFrom: "2026-11-20",
  confidence: "observed",
  sources: [{ app: "health", eventId: "hev1" }],
  ...extra,
});

describe("memory store", () => {
  it("creates a memory with checked sources and records a gateway event", async () => {
    const { db, sql } = sqliteD1();
    const id = await applyOne(ctx(db, agentWho), { op: "create", memory: fact("Ian takes magnesium at bedtime.") });
    const m = await getMemory(db, id);
    expect(m).toMatchObject({ text: "Ian takes magnesium at bedtime.", status: "active", author: "agent:job:j1", sources: [{ app: "health", eventId: "hev1" }] });
    expect(sql.prepare("SELECT type, entity_id FROM events").all()).toEqual([{ type: "memory.created", entity_id: id }]);
  });

  it("refuses unknown events, agents quoting Ian, and agents stating", async () => {
    const { db } = sqliteD1();
    await expect(applyOne(ctx(db, agentWho), { op: "create", memory: fact("x", { sources: [{ app: "health", eventId: "nope" }] }) })).rejects.toThrow(
      /Events not found in health: nope/,
    );
    await expect(applyOne(ctx(db, agentWho), { op: "create", memory: fact("x", { sources: [{ said: "I do" }] }) })).rejects.toThrow(MemoryRefused);
    await expect(applyOne(ctx(db, agentWho), { op: "create", memory: fact("x", { confidence: "stated" }) })).rejects.toThrow(/Only Ian's words/);
  });

  it("never edits text, keeps the chain on supersede, and answers asOf", async () => {
    const { db, sql } = sqliteD1();
    const a = await applyOne(ctx(db, agentWho, Date.parse("2026-11-21T12:00:00Z")), { op: "create", memory: fact("Ian takes 200 mg magnesium.") });
    expect(() => sql.exec(`UPDATE memories SET text = 'changed' WHERE id = '${a}'`)).toThrow(/immutable/);
    const b = await applyOne(ctx(db, agentWho, Date.parse("2026-12-03T12:00:00Z")), {
      op: "supersede",
      id: a,
      reason: "dose changed",
      memory: fact("Ian takes 400 mg magnesium.", { validFrom: "2026-12-03" }),
    });
    expect((await getMemory(db, a))!.status).toBe("superseded");
    expect((await memoryChain(db, b)).map((m) => m.id)).toEqual([a, b]);
    expect((await searchMemories(db, { q: "magnesium", limit: 10 })).map((m) => m.id)).toEqual([b]);
    expect((await searchMemories(db, { asOf: "2026-11-25", limit: 10 })).map((m) => m.text)).toEqual(["Ian takes 200 mg magnesium."]);
  });

  it("refuses memories naming an app bound with memory none", async () => {
    const { db } = sqliteD1();
    const c = { ...ctx(db, ownerWho), noMemoryApps: ["epistolary"] };
    const crm = { sources: [{ said: "Sam is moving to Lisbon" }], confidence: "stated" as const };
    await expect(applyOne(c, { op: "create", memory: fact("Sam is moving.", { ...crm, apps: ["epistolary"], subject: undefined }) })).rejects.toThrow(
      /epistolary keeps no memories/,
    );
    await expect(
      applyOne(c, { op: "create", memory: fact("Sam is moving.", { ...crm, apps: ["health"], subject: { app: "epistolary", type: "person", id: "p1" } }) }),
    ).rejects.toThrow(/epistolary keeps no memories/);
    const ok = await applyOne(c, { op: "create", memory: fact("Ian takes magnesium.") });
    expect((await getMemory(db, ok))!.status).toBe("active");
  });

  it("lets only Ian change what Ian said", async () => {
    const { db } = sqliteD1();
    const mine = await applyOne(ctx(db, ownerWho), {
      op: "create",
      memory: fact("Ian moved magnesium to bedtime because it made him drowsy.", { confidence: "stated", sources: [{ said: "it made me drowsy" }] }),
    });
    await expect(applyOne(ctx(db, agentWho), { op: "end", id: mine, validTo: "2026-12-05", sources: [{ app: "health", eventId: "hev1" }] })).rejects.toThrow(
      /Ian's own/,
    );
    await expect(retractMemory(ctx(db, agentWho), mine, "wrong")).rejects.toThrow(/Ian's own/);
    await retractMemory(ctx(db, ownerWho), mine, "forget it");
    expect((await getMemory(db, mine))!.status).toBe("retracted");
  });

  it("applies a run once, lists refused ops, and only moves cursors forward", async () => {
    const { db, sql } = sqliteD1();
    const ops: MemoryOp[] = [
      { op: "create", memory: fact("A.", { apps: ["better-everyday"], subject: undefined, sources: [{ app: "better-everyday", eventId: "ev1" }] }) },
      { op: "create", memory: fact("B.", { sources: [{ app: "health", eventId: "missing" }] }) },
      { op: "conflict", text: "The log says magnesium was paused, Ian said he takes it.", sources: [{ app: "health", eventId: "hev1" }] },
    ];
    const first = await applyRun(ctx(db, agentWho), { jobId: "j1", ops, cursors: { "better-everyday": 40, health: 3 } });
    expect(first).toMatchObject({ created: 1, conflicts: 1, rejected: [{ index: 1 }], cursors: { "better-everyday": 40, health: 3 }, repeated: false });
    const again = await applyRun(ctx(db, agentWho), { jobId: "j1", ops, cursors: { "better-everyday": 40 } });
    expect(again.repeated).toBe(true);
    expect(sql.prepare("SELECT COUNT(*) AS n FROM memories").get()).toEqual({ n: 1 });
    await applyRun(ctx(db, agentWho), { jobId: "j2", ops: [], cursors: { "better-everyday": 10 } });
    expect(sql.prepare("SELECT seq FROM memory_cursors WHERE app = 'better-everyday'").get()).toEqual({ seq: 40 });
  });

  it("leaves private apps out of the brief unless asked", async () => {
    const { db } = sqliteD1();
    await applyOne(ctx(db, agentWho), { op: "create", memory: fact("Health fact.") });
    await applyOne(ctx(db, agentWho), {
      op: "create",
      memory: fact("Learning ikebana.", { apps: ["better-everyday"], subject: undefined, sources: [{ app: "better-everyday", eventId: "ev2" }] }),
    });
    const brief = await memoryBrief(db, { privateApps: ["health"], limit: 10, maxChars: 4000 });
    expect(brief.memories.map((m) => m.text)).toEqual(["Learning ikebana."]);
    expect(brief.leftOut).toEqual(["health"]);
    const asked = await memoryBrief(db, { apps: ["health"], privateApps: ["health"], limit: 10, maxChars: 4000 });
    expect(asked.memories.map((m) => m.text)).toEqual(["Health fact."]);
  });
});

const ok = (data: unknown): McpToolResult => ({ ok: true, data, text: JSON.stringify(data) });
const tool = (name: string): McpToolDescriptor => ({ name, title: name, description: name, access: "read", inputSchema: { type: "object" }, annotations: {} });

/** An app whose event log holds `rows`, answering events_sql (by id) and events_recent (afterSeq). */
function logApp(rows: { seq: number; id: string; type: string }[]): McpAppEntrypoint {
  return {
    listTools: async () => [tool("events_sql"), tool("events_recent")],
    callTool: async (name, args) => {
      const a = args as { params?: string[]; afterSeq?: number; limit?: number };
      if (name === "events_sql") return ok({ rows: rows.filter((r) => a.params?.includes(r.id)).map((r) => ({ id: r.id })) });
      const after = rows.filter((r) => r.seq > (a.afterSeq ?? 0)).slice(0, a.limit ?? 50);
      const events = after.map((r) => ({
        ...r,
        app: "x",
        actorKind: "human",
        actorId: "owner",
        via: "app",
        entityType: "item",
        entityId: "itm_1",
        payload: {},
        occurredAt: "2026-12-05T15:00:00.000Z",
        recordedAt: "2026-12-05T15:00:00.000Z",
        localDate: "2026-12-05",
        correlation: null,
        causedBy: null,
        v: 1,
      }));
      return ok({ events, nextSeq: after.length ? after[after.length - 1]!.seq : (a.afterSeq ?? null) });
    },
  };
}

function federation() {
  return createFederation([
    { ...APPS[0]!, entrypoint: logApp([{ seq: 1, id: "ev1", type: "topic.created" }]) },
    { ...APPS[1]!, entrypoint: logApp([{ seq: 1, id: "hev1", type: "item.paused" }, { seq: 2, id: "hev2", type: "item.updated" }]) },
  ]);
}

describe("memory tools", () => {
  const reader: McpCaller = { userId: "github-1", clientId: "c", clientName: "Claude", scopes: ["mcp:read"] };
  const saver: McpCaller = { ...reader, scopes: ["mcp:read", "mcp:memory"] };

  it("hides saving without mcp:memory or mcp:write", () => {
    const { db } = sqliteD1();
    const tools = memoryTools({ db, federation: federation(), caller: reader, apps: APPS, events, env });
    expect(tools.filter((t) => allowedTool(t, reader.scopes)).map((t) => t.descriptor.name)).toEqual(["memory_brief", "memory_search", "memory_get", "memory_sql"]);
    expect(tools.filter((t) => allowedTool(t, ["mcp:read", "mcp:write"])).length).toBe(tools.length);
  });

  it("notes Ian's words, writes with checked events, corrects, and reads only memory tables in SQL", async () => {
    const { db } = sqliteD1();
    const t = Object.fromEntries(memoryTools({ db, federation: federation(), caller: saver, apps: APPS, events, env }).map((x) => [x.descriptor.name, x]));
    const note = (await t.memory_note!.run({ text: "Ian wants short reviews on weekdays.", said: "keep weekday reviews short", apps: ["better-everyday"] })) as { id: string };
    expect((await getMemory(db, note.id))!).toMatchObject({ confidence: "stated", author: "owner", client: "Claude" });
    await expect(
      t.memory_write!.run({ kind: "fact", text: "x", apps: ["health"], validFrom: "2026-12-05", confidence: "observed", sources: [{ app: "health", eventId: "nope" }] }),
    ).rejects.toThrow(/Events not found/);
    const w = (await t.memory_write!.run({
      kind: "fact",
      text: "Ian paused magnesium on 5 December.",
      apps: ["health"],
      validFrom: "2026-12-05",
      confidence: "observed",
      sources: [{ app: "health", eventId: "hev1" }],
    })) as { id: string };
    const c = (await t.memory_correct!.run({ id: w.id, text: "Ian paused magnesium while travelling.", said: "only paused it for the trip" })) as { id: string };
    expect((await getMemory(db, w.id))!.supersededBy).toBe(c.id);
    const got = (await t.memory_get!.run({ id: w.id })) as { events: { id: string }[] };
    expect(got.events.map((e) => e.id)).toEqual(["hev1"]);
    expect(((await t.memory_sql!.run({ sql: "SELECT COUNT(*) AS n FROM memories" })) as { rows: unknown[] }).rows).toEqual([{ n: 3 }]);
    await expect(t.memory_sql!.run({ sql: "SELECT * FROM mcp_calls" })).rejects.toThrow(/only the memory tables/);
  });
});

describe("memory worker routes and the nightly job", () => {
  async function setup() {
    const { db, sql } = sqliteD1();
    const fed = federation();
    const { app } = createMemoryRoutes({ apps: APPS, events: events as never, federation: () => fed, timeZone: () => "America/New_York" });
    const e = { ...env, DB: db };
    const fetchApp = (path: string, init: RequestInit = {}) => app.fetch(new Request(`https://gw.test${path}`, init), e as never);
    const json = (r: Response) => r.json() as Promise<Record<string, unknown>>;
    const device = await json(
      await fetchApp("/v1/auth/tokens", { method: "POST", headers: { authorization: "Bearer setup-secret", "content-type": "application/json" }, body: JSON.stringify({ name: "Ian", kind: "device" }) }),
    );
    const worker = await json(
      await fetchApp("/v1/auth/tokens", {
        method: "POST",
        headers: { authorization: `Bearer ${device.token}`, "content-type": "application/json" },
        body: JSON.stringify({ name: "Mac mini memory", kind: "worker" }),
      }),
    );
    return { db, sql, fetchApp, workerToken: String(worker.token) };
  }

  it("queues one run per local date from 4 AM", async () => {
    const { db } = sqliteD1();
    expect(await enqueueMemoryRun(db, "America/New_York", Date.parse("2026-12-06T08:00:00Z"))).toBeNull(); // 3 AM
    expect(await enqueueMemoryRun(db, "America/New_York", Date.parse("2026-12-06T09:30:00Z"))).toMatch(/./);
    expect(await enqueueMemoryRun(db, "America/New_York", Date.parse("2026-12-06T10:30:00Z"))).toBeNull();
  });

  it("limits the worker token to the queue and the memory routes", async () => {
    const { fetchApp, workerToken } = await setup();
    expect((await fetchApp("/v1/jobs", { headers: { authorization: `Bearer ${workerToken}` } })).status).toBe(403);
    expect((await fetchApp("/v1/memory/context", { headers: { authorization: `Bearer ${workerToken}` } })).status).toBe(200);
  });

  it("runs a nightly job end to end: files for Claude, apply, cursors", async () => {
    const { db, sql, fetchApp, workerToken } = await setup();
    const jobId = (await enqueueMemoryRun(db, "America/New_York", Date.parse("2026-12-06T09:30:00Z")))!;
    const fakeFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const u = new URL(String(input));
      return fetchApp(`${u.pathname}${u.search}`, init);
    }) as typeof fetch;
    let prompt = "";
    const query: AgentQuery = async function* (params) {
      prompt = params.prompt;
      const cwd = (params.options as { cwd: string }).cwd;
      const healthEvents = JSON.parse(await readFile(join(cwd, "events", "health.json"), "utf8")) as { id: string }[];
      expect(healthEvents.map((e) => e.id)).toEqual(["hev1", "hev2"]);
      await writeFile(
        join(cwd, "out", "memories.json"),
        JSON.stringify({
          ops: [
            { op: "create", memory: fact("Ian paused magnesium on 5 December.", { validFrom: "2026-12-05" }) },
            { op: "create", memory: fact("A pattern.", { kind: "pattern" }) },
          ],
        }),
      );
      yield { type: "result", subtype: "success", is_error: false, result: "done" };
    };
    const handle = createMemoryJob({ gatewayUrl: "https://gw.test", token: workerToken, jobsDir: await mkdtemp(join(tmpdir(), "mem-")), query, fetch: fakeFetch });
    const job = { id: jobId, type: "memory.nightly", input: { date: "2026-12-06" } } as never;
    const jobCtx = { signal: new AbortController().signal, progress: () => {}, log: { info() {}, warn() {}, error() {} } } as unknown as JobContext;
    const result = await handle(job, jobCtx);
    expect(prompt).toContain("New events tonight: better-everyday: 1, health: 2.");
    expect(result).toMatchObject({ created: 1, rejected: [], cursors: { "better-everyday": 1, health: 2 } });
    expect(sql.prepare("SELECT text, job_id FROM memories").all()).toEqual([{ text: "Ian paused magnesium on 5 December.", job_id: jobId }]);
    // An apply for a job id the gateway's queue does not have is refused.
    const quiet = await createMemoryJob({ gatewayUrl: "https://gw.test", token: workerToken, jobsDir: await mkdtemp(join(tmpdir(), "mem-")), fetch: fakeFetch })(
      { id: jobId + "b", type: "memory.nightly" } as never,
      jobCtx,
    ).catch((e: Error) => e);
    expect(String(quiet)).toMatch(/404/);
  });
});
