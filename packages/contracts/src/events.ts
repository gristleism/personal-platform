import { z } from "zod";

/**
 * The event log (platform `docs/event-log.md`): one append-only `events` table
 * in every app's D1, written by `@platform/api` events helpers in the same D1
 * batch as the change it describes, read by agents through the MCP tools
 * `events_recent`, `events_sql` and `sql_schema` (and the gateway's cross-app
 * versions). App tables stay the source of truth for current state; the log is
 * the history beside them.
 */

/** Who did it: Ian (in the app or with a device token), an agent (worker, service token, Claude over MCP), or the system (cron, queue). */
export const EventActorKind = z.enum(["human", "agent", "system"]);
export type EventActorKind = z.infer<typeof EventActorKind>;

/** Through what: the phone app, the HTTP API, an MCP tool, the job worker, a cron, a queue consumer. */
export const EventVia = z.enum(["app", "api", "mcp", "worker", "cron", "queue"]);
export type EventVia = z.infer<typeof EventVia>;

export const EventActor = z.object({
  kind: EventActorKind,
  /** `owner`, `worker:macmini-1`, `service:<token name>`, `mcp:<client name>`, `cron:*\/5`. */
  id: z.string().min(1).max(200),
  via: EventVia,
});
export type EventActor = z.infer<typeof EventActor>;

/** Dotted, lower case, past tense: `item.paused`, `job.completed`, `quiz.answered`. */
export const EVENT_TYPE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;
export const EventType = z.string().max(64).regex(EVENT_TYPE, "dotted lower case, e.g. item.paused");

/** Payloads larger than this (UTF-8 bytes of the JSON) are replaced by `{truncated: true, bytes}`. */
export const EVENT_PAYLOAD_MAX_BYTES = 16 * 1024;
/** An event's time may be at most this far ahead of the server's clock; later is capped to now. */
export const EVENT_MAX_FUTURE_MS = 5 * 60_000;

/** What app code passes to the helpers; the rest (id, app, actor, times, local date) is filled in. */
export const EventInput = z.object({
  type: EventType,
  entity: z.object({ type: z.string().min(1).max(64), id: z.string().min(1).max(200) }).optional(),
  payload: z.record(z.unknown()).optional(),
  /** When it happened, if not now (e.g. the phone's own time). ISO 8601. */
  occurredAt: z.string().datetime({ offset: true }).optional(),
  /** Give an id to make retries idempotent (an existing id is not written twice). Default: a new ULID. */
  id: z.string().min(1).max(100).optional(),
  /** Id of the event that caused this one. */
  causedBy: z.string().max(100).optional(),
  /** Payload version for this type; bump when its shape changes. */
  v: z.number().int().min(1).optional(),
});
export type EventInput = z.input<typeof EventInput>;

/** A row of `events`, as the MCP tools return it. */
export const EventRecord = z.object({
  seq: z.number().int(),
  id: z.string(),
  app: z.string(),
  type: z.string(),
  actorKind: EventActorKind,
  actorId: z.string(),
  via: EventVia,
  entityType: z.string().nullable(),
  entityId: z.string().nullable(),
  payload: z.unknown(),
  occurredAt: z.string(),
  recordedAt: z.string(),
  localDate: z.string(),
  correlation: z.string().nullable(),
  causedBy: z.string().nullable(),
  v: z.number().int(),
});
export type EventRecord = z.infer<typeof EventRecord>;

/** `events_sql`: rows returned at most per call (default 100). */
export const EVENTS_SQL_MAX_ROWS = 500;
export const EVENTS_SQL_DEFAULT_ROWS = 100;
export const EVENTS_SQL_MAX_CHARS = 10_000;

/**
 * Tables `events_sql` refuses, because they hold secrets or token hashes:
 * exact names, plus every name starting with `sqlite_` or `_cf_`.
 */
export const EVENTS_SQL_DENIED_TABLES = ["api_tokens", "device_pairings", "owner_identities"] as const;
export const EVENTS_SQL_DENIED_PREFIXES = ["sqlite_", "_cf_"] as const;

export const EventsSqlInput = z.object({
  sql: z
    .string()
    .min(1)
    .max(EVENTS_SQL_MAX_CHARS)
    .describe("One read-only SQLite query (SELECT or WITH). The app's D1: the `events` table and every other table but the secret ones."),
  params: z
    .array(z.union([z.string(), z.number(), z.null()]))
    .max(50)
    .optional()
    .describe("Values for ? placeholders, in order."),
  limit: z.number().int().min(1).max(EVENTS_SQL_MAX_ROWS).default(EVENTS_SQL_DEFAULT_ROWS).describe("Most rows to return."),
});
export type EventsSqlInput = z.input<typeof EventsSqlInput>;

export const EventsSqlResult = z.object({
  columns: z.array(z.string()),
  rows: z.array(z.record(z.unknown())),
  /** True when the query had more rows than `limit`. */
  truncated: z.boolean(),
  rowsRead: z.number().int().nullable(),
});
export type EventsSqlResult = z.infer<typeof EventsSqlResult>;
