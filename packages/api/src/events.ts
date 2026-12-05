import type { Context } from "hono";
import {
  EVENT_MAX_FUTURE_MS,
  EVENT_PAYLOAD_MAX_BYTES,
  EVENTS_SQL_DENIED_PREFIXES,
  EVENTS_SQL_DENIED_TABLES,
  EventActor,
  EventInput,
  type EventRecord,
  type EventsSqlResult,
  WORKER_TOKEN_KIND,
  localDate,
} from "@platform/contracts";
import type { AuthContext, PlatformBindings, PlatformEnv } from "./env";

/**
 * The event log (platform `docs/event-log.md`). An app creates one `EventLog`
 * with its id and writes events through it, in the same `db.batch([...])` as
 * the change each one describes:
 *
 *   const events = createEventLog({ app: "health" });
 *   await db.batch([updateItem, events.forRequest(c, { type: "item.paused", entity: { type: "item", id } })]);
 *
 * Outside a request (cron, queue, MCP) give the actor yourself with
 * `statement(db, env, actor, input)`. Platform routes (tokens, jobs, MCP write
 * tools) record their own events when they are given the log.
 */

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A ULID: 10 characters of millisecond time, then 16 random; sorts by time. */
export function ulid(now: number = Date.now()): string {
  let t = Math.max(0, Math.floor(now));
  let time = "";
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[t % 32]! + time;
    t = Math.floor(t / 32);
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let rand = "";
  for (const b of bytes) rand += CROCKFORD[b % 32]!;
  return time + rand;
}

/** The actor of a request, from its token (or the actor an in-process MCP call set): device and setup tokens are Ian; worker and other tokens are agents. */
export function actorFromAuth(auth: AuthContext | undefined): EventActor {
  if (!auth) return { kind: "system", id: "unauthenticated", via: "api" };
  if (auth.actor) return auth.actor;
  if (auth.kind === "device") return { kind: "human", id: "owner", via: "app" };
  if (auth.kind === "setup") return { kind: "human", id: "owner", via: "api" };
  const who = auth.tokenName ?? auth.tokenId ?? "unknown";
  if (auth.kind === WORKER_TOKEN_KIND) return { kind: "agent", id: `worker:${who}`, via: "worker" };
  return { kind: "agent", id: `${auth.kind}:${who}`, via: "api" };
}

/** The actor of an MCP tool call: always an agent, named by its OAuth client. */
export const mcpActor = (caller: { clientId: string; clientName?: string }): EventActor => ({
  kind: "agent",
  id: `mcp:${(caller.clientName || caller.clientId).slice(0, 190)}`,
  via: "mcp",
});

/** A Hono context of any app whose env extends `PlatformEnv` (its bindings and variables are read as the platform's). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyContext = Context<any, any, any>;

export interface EventLogOptions<E extends PlatformBindings = PlatformBindings> {
  /** The app's id, stored in every row: `health`, `better-everyday`. */
  app: string;
  /** The owner's time zone for `local_date`. Default: the env var `TIME_ZONE`, else UTC. */
  timeZone?: string | ((env: E) => string | undefined);
}

export interface StatementOptions {
  /** Request id, job id or MCP call that caused it. */
  correlation?: string;
  /** Server time, for tests. */
  now?: number;
}

export interface EventLog<E extends PlatformBindings = PlatformBindings> {
  readonly app: string;
  /** An INSERT for one event, to put in the same `db.batch` as the change. A repeated `id` writes nothing. */
  statement(db: D1Database, env: E, actor: EventActor, input: EventInput, opts?: StatementOptions): D1PreparedStatement;
  /** `statement` with the request's actor (from its token) and request id. Takes any app's Hono context. */
  forRequest(c: AnyContext, input: EventInput): D1PreparedStatement;
  /** Writes one event now, for a change that has no batch. */
  record(c: AnyContext, input: EventInput): Promise<void>;
  /**
   * Deletes events (an explicit delete, e.g. a purged topic) and records an
   * `events.purged` row with the reason and the count, never the content.
   * `where` is SQL over `events` with `?` placeholders.
   */
  purge(db: D1Database, env: E, actor: EventActor, where: { sql: string; params: unknown[] }, reason: string): D1PreparedStatement[];
}

const INSERT_SQL = `INSERT INTO events
  (id, app, type, actor_kind, actor_id, via, entity_type, entity_id, payload, occurred_at, recorded_at, local_date, correlation, caused_by, v)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (id) DO NOTHING`;

/** The payload as JSON, or a short marker when it is over `EVENT_PAYLOAD_MAX_BYTES`. */
export function payloadJson(payload: Record<string, unknown> | undefined): string {
  const json = JSON.stringify(payload ?? {});
  const bytes = new TextEncoder().encode(json).length;
  if (bytes <= EVENT_PAYLOAD_MAX_BYTES) return json;
  console.warn(JSON.stringify({ msg: "event_payload_truncated", bytes }));
  return JSON.stringify({ truncated: true, bytes });
}

export function createEventLog<E extends PlatformBindings = PlatformBindings>(options: EventLogOptions<E>): EventLog<E> {
  const { app } = options;
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(app)) throw new Error(`createEventLog: app id ${JSON.stringify(app)} must be lower-case letters, digits and -`);

  const zoneOf = (env: E): string => {
    const tz = typeof options.timeZone === "function" ? options.timeZone(env) : options.timeZone;
    return tz || (env as unknown as { TIME_ZONE?: string }).TIME_ZONE || "UTC";
  };

  const statement: EventLog<E>["statement"] = (db, env, rawActor, rawInput, opts = {}) => {
    const actor = EventActor.parse(rawActor);
    const input = EventInput.parse(rawInput);
    const now = opts.now ?? Date.now();
    const asked = input.occurredAt ? Date.parse(input.occurredAt) : now;
    const occurred = Math.min(asked, now + EVENT_MAX_FUTURE_MS);
    const occurredAt = new Date(occurred).toISOString();
    return db
      .prepare(INSERT_SQL)
      .bind(
        input.id ?? ulid(now),
        app,
        input.type,
        actor.kind,
        actor.id,
        actor.via,
        input.entity?.type ?? null,
        input.entity?.id ?? null,
        payloadJson(input.payload),
        occurredAt,
        new Date(now).toISOString(),
        localDate(occurred, zoneOf(env)),
        opts.correlation ?? null,
        input.causedBy ?? null,
        input.v ?? 1,
      );
  };

  const forRequest: EventLog<E>["forRequest"] = (anyC, input) => {
    const c = anyC as Context<PlatformEnv>;
    return statement(c.env.DB, c.env as unknown as E, actorFromAuth(c.get("auth")), input, { correlation: c.get("requestId") });
  };

  return {
    app,
    statement,
    forRequest,
    async record(c, input) {
      await forRequest(c, input).run();
    },
    purge(db, env, actor, where, reason) {
      const del = db.prepare(`DELETE FROM events WHERE ${where.sql}`).bind(...where.params);
      // changes() is the DELETE's count: the statements run in order in one batch.
      const now = Date.now();
      const record = db
        .prepare(
          `INSERT INTO events (id, app, type, actor_kind, actor_id, via, payload, occurred_at, recorded_at, local_date)
           SELECT ?, ?, 'events.purged', ?, ?, ?, json_object('reason', ?, 'deleted', changes()), ?, ?, ?`,
        )
        .bind(
          ulid(now),
          app,
          actor.kind,
          actor.id,
          actor.via,
          reason.slice(0, 500),
          new Date(now).toISOString(),
          new Date(now).toISOString(),
          localDate(now, zoneOf(env)),
        );
      return [del, record];
    },
  };
}

// ---- reading ------------------------------------------------------------------

type EventRow = {
  seq: number;
  id: string;
  app: string;
  type: string;
  actor_kind: EventRecord["actorKind"];
  actor_id: string;
  via: EventRecord["via"];
  entity_type: string | null;
  entity_id: string | null;
  payload: string;
  occurred_at: string;
  recorded_at: string;
  local_date: string;
  correlation: string | null;
  caused_by: string | null;
  v: number;
};

export function eventFromRow(r: EventRow): EventRecord {
  let payload: unknown = r.payload;
  try {
    payload = JSON.parse(r.payload);
  } catch {
    /* keep the text */
  }
  return {
    seq: r.seq,
    id: r.id,
    app: r.app,
    type: r.type,
    actorKind: r.actor_kind,
    actorId: r.actor_id,
    via: r.via,
    entityType: r.entity_type,
    entityId: r.entity_id,
    payload,
    occurredAt: r.occurred_at,
    recordedAt: r.recorded_at,
    localDate: r.local_date,
    correlation: r.correlation,
    causedBy: r.caused_by,
    v: r.v,
  };
}

export interface RecentEventsQuery {
  /** Exact type, or a prefix ending in `.*` (`job.*`). */
  type?: string;
  entityType?: string;
  entityId?: string;
  actorKind?: EventRecord["actorKind"];
  /** ISO times on occurred_at: since inclusive, until exclusive. */
  since?: string;
  until?: string;
  /** Page forward from this seq (oldest first); without it, newest first. */
  afterSeq?: number;
  limit: number;
}

export async function recentEvents(db: D1Database, q: RecentEventsQuery): Promise<{ events: EventRecord[]; nextSeq: number | null }> {
  const where: string[] = [];
  const binds: unknown[] = [];
  if (q.type) {
    if (q.type.endsWith(".*")) {
      where.push("substr(type, 1, ?) = ?");
      const prefix = q.type.slice(0, -1);
      binds.push(prefix.length, prefix);
    } else {
      where.push("type = ?");
      binds.push(q.type);
    }
  }
  for (const [col, v] of [
    ["entity_type", q.entityType],
    ["entity_id", q.entityId],
    ["actor_kind", q.actorKind],
  ] as const) {
    if (v !== undefined) {
      where.push(`${col} = ?`);
      binds.push(v);
    }
  }
  if (q.since) {
    where.push("occurred_at >= ?");
    binds.push(new Date(q.since).toISOString());
  }
  if (q.until) {
    where.push("occurred_at < ?");
    binds.push(new Date(q.until).toISOString());
  }
  const forward = q.afterSeq !== undefined;
  if (forward) {
    where.push("seq > ?");
    binds.push(q.afterSeq);
  }
  const { results } = await db
    .prepare(
      `SELECT * FROM events${where.length ? ` WHERE ${where.join(" AND ")}` : ""}
       ORDER BY ${forward ? "seq ASC" : "occurred_at DESC, seq DESC"} LIMIT ?`,
    )
    .bind(...binds, q.limit)
    .all<EventRow>();
  const events = results.map(eventFromRow);
  const maxSeq = events.reduce((m, e) => Math.max(m, e.seq), forward ? q.afterSeq! : 0);
  return { events, nextSeq: events.length ? maxSeq : (q.afterSeq ?? null) };
}

// ---- read-only SQL ------------------------------------------------------------

export type SqlCheck = { ok: true; body: string } | { ok: false; reason: string };

const deniedName = (name: string) => {
  const n = name.trim().toLowerCase();
  return (EVENTS_SQL_DENIED_TABLES as readonly string[]).includes(n) || EVENTS_SQL_DENIED_PREFIXES.some((p) => n.startsWith(p));
};

/**
 * Checks that `sql` is one query that can only read: a single statement
 * starting with SELECT or WITH, balanced parentheses, no `;` but at the end,
 * and no mention of a secret table (as a word, a quoted name or a string,
 * since SQLite takes a string as a table name). The query is then run wrapped
 * as `SELECT * FROM (<sql>) LIMIT ?`, where SQLite accepts only a query, so a
 * write is a syntax error even if this check missed it.
 */
export function checkReadOnlySql(sql: string): SqlCheck {
  const body = sql.replace(/[\s;]+$/, "");
  const words: string[] = [];
  const names: string[] = [];
  let depth = 0;
  let i = 0;
  const n = body.length;
  while (i < n) {
    const ch = body[i]!;
    if (ch === "-" && body[i + 1] === "-") {
      const end = body.indexOf("\n", i);
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (ch === "/" && body[i + 1] === "*") {
      const end = body.indexOf("*/", i + 2);
      if (end === -1) return { ok: false, reason: "An unclosed /* comment." };
      i = end + 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`" || ch === "[") {
      const close = ch === "[" ? "]" : ch;
      let j = i + 1;
      let text = "";
      for (;;) {
        if (j >= n) return { ok: false, reason: `An unclosed ${ch} quote.` };
        if (body[j] === close) {
          if (close !== "]" && body[j + 1] === close) {
            text += close;
            j += 2;
            continue;
          }
          break;
        }
        text += body[j];
        j++;
      }
      names.push(text);
      i = j + 1;
      continue;
    }
    if (ch === ";") return { ok: false, reason: "Only one statement: remove the ; in the middle." };
    if (ch === "(") depth++;
    if (ch === ")" && --depth < 0) return { ok: false, reason: "Unbalanced parentheses." };
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$]/.test(body[j]!)) j++;
      words.push(body.slice(i, j));
      i = j;
      continue;
    }
    i++;
  }
  if (depth !== 0) return { ok: false, reason: "Unbalanced parentheses." };
  const first = words[0]?.toLowerCase();
  if (first !== "select" && first !== "with") return { ok: false, reason: "Only read queries: start with SELECT or WITH." };
  const denied = [...words, ...names].find(deniedName);
  if (denied) return { ok: false, reason: `${denied} holds secrets and cannot be queried.` };
  return { ok: true, body };
}

export class SqlRefused extends Error {}

/** Runs a checked read-only query; throws `SqlRefused` with the reason when the check fails. */
export async function runReadOnlySql(
  db: D1Database,
  q: { sql: string; params?: (string | number | null)[]; limit: number },
): Promise<EventsSqlResult> {
  const check = checkReadOnlySql(q.sql);
  if (!check.ok) throw new SqlRefused(check.reason);
  const res = await db
    .prepare(`SELECT * FROM (\n${check.body}\n) LIMIT ?`)
    .bind(...(q.params ?? []), q.limit + 1)
    .all<Record<string, unknown>>();
  const truncated = res.results.length > q.limit;
  const rows = truncated ? res.results.slice(0, q.limit) : res.results;
  const meta = res.meta as { rows_read?: number } | undefined;
  return { columns: rows[0] ? Object.keys(rows[0]) : [], rows, truncated, rowsRead: meta?.rows_read ?? null };
}

/** The app's tables and columns (secret tables left out) and the event types with counts, for writing queries. */
export async function sqlSchema(db: D1Database) {
  const tables = await db
    .prepare("SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') ORDER BY name")
    .all<{ name: string; type: string }>();
  const visible = tables.results.filter((t) => !deniedName(t.name) && t.name !== "d1_migrations");
  const columns = visible.length
    ? await db.batch(visible.map((t) => db.prepare("SELECT name, type FROM pragma_table_info(?)").bind(t.name)))
    : [];
  let eventTypes: { type: string; count: number; last: string }[] = [];
  if (visible.some((t) => t.name === "events")) {
    const r = await db
      .prepare("SELECT type, COUNT(*) AS count, MAX(occurred_at) AS last FROM events GROUP BY type ORDER BY count DESC LIMIT 200")
      .all<{ type: string; count: number; last: string }>();
    eventTypes = r.results;
  }
  return {
    tables: visible.map((t, i) => ({
      name: t.name,
      kind: t.type,
      columns: ((columns[i]?.results ?? []) as { name: string; type: string }[]).map((c) => `${c.name} ${c.type}`.trim()),
    })),
    eventTypes,
    notes:
      "Times are ISO 8601 UTC text; local_date is the owner's day. JSON columns are text: use json_extract(payload, '$.field'). " +
      "Refused tables: " +
      [...EVENTS_SQL_DENIED_TABLES, ...EVENTS_SQL_DENIED_PREFIXES.map((p) => `${p}*`)].join(", ") +
      ".",
  };
}
