# Event log: one append-only history that agents can query with SQL (design, not built)

Status: agreed with Ian on 2026-12-05 (answers at the end); being built in phases. It sits on top of the MCP
gateway (`docs/mcp-gateway.md`) and is meant as the foundation of a later memory system.

## Goal

Give every app one append-only table that says what happened, who did it (Ian or an agent), to
what, and when, in the same shape in every app, so that Claude (through the gateway) can answer
"what changed in my stack this month", "what did the worker do last night", "when did I last pause
a topic and why" with plain SQL, and so that a memory system can later be built by reading it.

Not goals: replacing telemetry, error logs or request logs (they have their own tables and
retention); event sourcing (app tables stay the source of truth for current state; the log is
history beside them); a shared database.

## What exists today

| Where | What it records | Good for history? |
| - | - | - |
| Better Everyday `learner_events` (`0001_init.sql`) | Every learner event the phone sends (`POST /v1/events`, client ids, offline queue on `@platform/app/outbox` since v0.14.0): 37 event names, 476 rows on staging since 2026-12-02 | Yes for learning, but app-specific shape (`name`, `item_id`, `detail`), human actions only, nothing the server or the worker does |
| Better Everyday `jobs`, `reviews`, `alerts`, `stream_positions`, ... | Current state, some of it with history (one `reviews` row per grade) | Partly; each table its own shape |
| Health `plan_versions`, `check_offs`, `workouts`, `research_requests`, `plan_proposals` | Plan versions are a history; the rest are records that get updated in place | Partly; items, settings and topics are overwritten with no trail (staging has no rows yet) |
| Platform `telemetry_events`, `error_log`, `cron_runs`, `jobs` (in every app) | Metrics, unhandled errors, cron heartbeats, the job queue's current state | No: operational, pruned after 30 days, no actor |
| Gateway `mcp_calls` (`personal-gateway` D1) | One row per MCP tool call: client, tool, argument summary, outcome | Yes for "what did Claude ask", but not what changed in an app; 90-day pruning |
| Workers Logs | Structured request logs | No: not queryable in SQL, short retention |

So: Better Everyday has a real append-only log, but only of learner actions and in its own shape.
Health has none. Nothing records what agents (the Mac worker, MCP writes, crons) changed.

## Shape

One table `events` in **each app's own D1**, created by a platform migration, written by a
platform helper in the **same D1 batch as the change it describes**, and read through a
platform MCP tool per app plus one cross-app tool at the gateway.

Why each app's own D1 and not a central log at the gateway:

- The event and the change commit together (`db.batch` is a transaction), so the log never
  misses a write and never records one that rolled back. A central log would need an outbox and a
  forwarder per app to get the same guarantee.
- It follows the agreed architecture: apps stay independent; an app works with the gateway down.
- Every app has the same table, so the gateway can run one query in each app and merge the rows
  (the `app` column says whose). Cross-app joins in SQL are rare for history questions
  ("everything that happened yesterday" is a union, not a join). If they become common, a central
  read copy can be filled from each app's `seq` cursor later without changing the apps' writes.
- Agents can join the log with the app's current tables in one query ("pauses of items that are
  still paused").

## Schema (`@platform/api` migration `0007_events.sql`)

```sql
-- Append-only history of what happened in this app: who did what to which entity, when.
-- Written only through @platform/api events helpers, in the same D1 batch as the change.
CREATE TABLE events (
  seq          INTEGER PRIMARY KEY AUTOINCREMENT, -- arrival order; readers page with seq > cursor
  id           TEXT NOT NULL UNIQUE,              -- ULID, or the client's id (idempotent retries)
  app          TEXT NOT NULL,                     -- 'better-everyday', 'health', ...
  type         TEXT NOT NULL,                     -- dotted past tense: 'item.paused', 'job.completed'
  actor_kind   TEXT NOT NULL CHECK (actor_kind IN ('human', 'agent', 'system')),
  actor_id     TEXT NOT NULL,                     -- 'owner', 'worker:macmini-1', 'mcp:claude.ai', 'cron:*/5'
  via          TEXT NOT NULL CHECK (via IN ('app', 'api', 'mcp', 'worker', 'cron', 'queue')),
  entity_type  TEXT,                              -- 'item', 'topic', 'job', 'plan', ...
  entity_id    TEXT,
  payload      TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload)),
  occurred_at  TEXT NOT NULL,                     -- ISO UTC; device clock for app events, capped 5 min ahead
  recorded_at  TEXT NOT NULL,                     -- ISO UTC; server clock
  local_date   TEXT NOT NULL,                     -- owner's local date of occurred_at (TIME_ZONE)
  correlation  TEXT,                              -- request id, job id or MCP call id that caused it
  caused_by    TEXT,                              -- id of the event that caused this one, if any
  v            INTEGER NOT NULL DEFAULT 1         -- payload version for this type
);
CREATE INDEX idx_events_occurred ON events (occurred_at);
CREATE INDEX idx_events_type ON events (type, occurred_at);
CREATE INDEX idx_events_entity ON events (entity_type, entity_id, occurred_at);
CREATE INDEX idx_events_actor ON events (actor_kind, occurred_at);
CREATE INDEX idx_events_date ON events (local_date);

CREATE TRIGGER events_no_update BEFORE UPDATE ON events
BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
```

Notes:

- `app` is the same in every row of one database. It is there so rows merged at the gateway, or
  copied anywhere later, still say where they came from.
- `local_date` is stored because "what happened on Tuesday" is the most common question and the
  owner's day is not the UTC day (`@platform/contracts` `localDate`).
- No updates, ever (trigger). Deletes are allowed only through `purgeEvents()`, for the two real
  cases: Better Everyday's purge of a topic archived over 30 days ago (Ian's explicit delete, it
  already deletes that topic's learner events) and a future "forget this" request. A purge writes
  an `events.purged` row with the count and the reason, never the content.
- No retention pruning. Estimate: a few hundred events a day at ~500 bytes is under 100 MB a year
  per app, against D1's 10 GB.

### Payload rules

- Small (capped at 16 KB by the helper) and stable per `type`; bump `v` when the shape changes.
- Updates carry what changed: `{"changes": {"amount": [250, 500], "paused_at": [null, "..."]}}`.
  That is what makes the log useful for introspection without reading old table states.
- A reason when there is one: `{"reason": "Ian: too much at once"}`, the request text of a plan
  proposal, the job's error kind.
- Never secrets, tokens or token hashes; no full documents (store the id, the document is in its
  table); no text fetched from the web (a title is fine, a transcript is not).

### Actors

Taken from the request by default, so most call sites never mention it:

| Caller | actor_kind | actor_id | via |
| - | - | - | - |
| `device` token (the phone) | human | `owner` | app |
| `service` token | agent | `service:<token name>` | api |
| `worker` token | agent | `worker:<worker id>` | worker |
| MCP tool call (phase 2 writes) | agent | `mcp:<client name>` | mcp |
| cron / queue handler | system | `cron:<expression>` / `queue:<name>` | cron / queue |

Ian acting through Claude is `agent` with `via: mcp`: the log should say a model made the change,
even when Ian asked for it. The gateway's `mcp_calls` row (joined on `correlation` = the MCP call
id) says who asked.

## How apps emit (`@platform/api` `events.ts`)

```ts
// Returns a prepared statement to put in the same db.batch([...]) as the change.
eventStatement(db, c, {type: "item.paused", entity: {type: "item", id}, payload: {reason}}): D1PreparedStatement
// Convenience when there is no batch: one INSERT.
recordEvent(db, c, input): Promise<void>
// Outside a request (cron, queue, MCP): give the actor yourself.
eventStatement(db, {app, actor: {kind: "system", id: "cron:*/5", via: "cron"}}, input)
purgeEvents(db, where, reason): D1PreparedStatement[]   // the deletes + the events.purged row
```

- `c` is the Hono context: the helper reads the app id, the token kind and name from
  `createTokenAuth`, the request id from the request log, and the time zone from the env, and
  fills `id` (ULID), `recorded_at`, `local_date`, `correlation`.
- Input is checked with the zod `EventInput` in `@platform/contracts` `events.ts`; apps can
  narrow `type` and `payload` per type with their own zod union in `packages/shared` (like
  Better Everyday's `LearnerEvent`).
- Platform code emits its own events, so every app gets them for free: the job routes
  (`job.enqueued`, `job.claimed`, `job.completed`, `job.failed`, `job.cancelled`, with the
  worker as actor; written right after the job's own update, since those routes are single
  statements guarded by the lease), token management (`token.minted` in the same batch as the
  insert, with `method` apple / pairing / api / setup_token, so it doubles as the sign-in record;
  `token.revoked`; never the token), and the tool registry for write tools (`mcp.tool_called` with
  the tool name and argument summary; reads stay only in the gateway's `mcp_calls`). Each is opt-in:
  `createTokenAuth`, `createJobRoutes` and `createToolRegistry` take `events`.
- The phone does not need a new path: apps emit on the server when a write route runs. An action
  that changes nothing on the server (opened a screen) is out of scope until an app needs it;
  Better Everyday already sends those as learner events.

### Per app

- **Health** (first, because it has no history at all): `item.created|updated|paused|resumed|deleted`,
  `checkoff.done|undone` (skipped items in the payload), `settings.changed`, `plan.saved`
  (version, note), `workout.logged`, `research.requested`, `topic.created|refreshed|deleted`,
  `question.asked|answered`, `proposal.drafted|accepted|discarded`. Each in the write route's
  existing batch.
- **Better Everyday**: in `commitEvents`, each accepted learner event is also written to `events`
  (`type` = the learner event name, `actor` human, `entity` the item, `payload` = `detail`, same
  id), in the same batch; the migration backfills the existing `learner_events` rows once. The
  existing `learner_events` readers do not change; the table can be retired later. Plus server
  events: `topic.created|paused|resumed|archived|purged`, `setup.ready|failed`, `batch.ready`,
  `module.activated|completed`, `worker_config.changed`, alerts raised and acknowledged.

## Querying it (MCP)

Two platform tools every app gets (in `createToolRegistry`'s `platformTools`, gateway names
`be_events_recent`, `health_events_sql`, ...), and one cross-app tool at the gateway:

- `events_recent {type?, entity?, actorKind?, since?, until?, afterSeq?, limit?}`: no SQL, newest
  first, for the common questions. Returns rows plus `nextSeq`.
- `events_sql {sql, params?, limit?}`: read-only SQL against the app's D1, for anything else.
- Gateway `gateway_events_sql {sql, params?, apps?, limit?}` and `gateway_events_recent`: runs the same query in each app (or the ones
  named) and returns the rows merged and sorted by `occurred_at` when the query selects it, each
  with `app`. A failing app is reported beside the others' rows, not as a failure of the call.
- `sql_schema {}`: the app's tables and columns (secret ones left out) and the event `type`s with
  counts and last time, so Claude can write joins.

How `events_sql` stays read-only (D1 has no read-only connection):

1. One statement, no `;` except at the end, must start with `SELECT` or `WITH`.
2. It is run wrapped as `SELECT * FROM (<sql>) LIMIT ?`. SQLite only accepts a query there, so an
   `INSERT`, `UPDATE`, `DELETE` (even with `RETURNING`), `DROP`, `ATTACH` or `PRAGMA` is a syntax
   error, not a write. (Checked on D1: a `WITH` query wrapped this way runs.)
3. Tables holding secrets are refused by name: `api_tokens`, `device_pairings`,
   `owner_identities`, `sqlite_*`, `_cf_*`.
4. Limits: 500 rows (default 100, `truncated` says when there were more), results over the MCP
   result cap refused as `too_large`, D1's own query time limit; `rowsRead` is returned so a costly
   query shows.
5. Every call is in `mcp_calls` already; the app adds nothing to `events` for reads.

The gateway design says "no raw SQL without a separate decision". This is that decision, limited
to reads: read-only SQL over the app's own D1, all tables but the secret ones above (agreed with
Ian, 2026-12-05).

## Foundation for memory

The log is the episodic record: what happened, in order, with who and why. A memory system is
built on top of it and never edits it:

- A memory agent (a scheduled Claude session, or a job on the Mac) reads each app's log from its
  last `seq` with `events_recent {afterSeq}`, and writes derived memories: facts ("Ian takes
  magnesium at bedtime since 2026-11-20"), summaries of a week, patterns ("skips Wednesday
  workouts"). Each memory cites the event ids it came from, so it can be checked and rebuilt.
- Where memories live: see `docs/memory.md` (proposal: the gateway's D1). Originally: a later design (likely the gateway's D1 or a small `memory` app with its
  own MCP tools); the log does not need to change for it.
- Agents can add to the log too, through a phase 2 gateway write tool (`log_note {app?, text,
  entity?}` -> `agent.noted`), so an agent's own observations become history the next one reads.
- Because every row has an actor, memory can tell what Ian did from what agents did, which the
  advice to "start with an event log agents can query with SQL" is really about.

## Plan

1. **Platform v0.19.0** (one PR here): contract `events.ts`, migration `0007_events.sql`,
   `@platform/api` `events.ts` (`eventStatement`, `recordEvent`, `purgeEvents`, actor from
   auth), events from the job routes, token routes, sign-in and MCP write tools, the two platform
   tools, the template's `CLAUDE.md` line. Tests: append-only trigger, actor mapping, the
   read-only guard against a list of write statements (each must fail and change nothing), schema
   output.
2. **Gateway**: the cross-app `events_sql` in `@platform/gateway` (same release), then
   `platform:update` in personal-gateway.
3. **Health** (own PR): copy the migration in under `0012_events.sql`, emit from every write route.
4. **Better Everyday** (own PR): migration `0020_events.sql` with the backfill, `commitEvents`
   writes both, server events listed above.
5. Done when Claude, connected to the gateway, answers "what did I and the agents change across
   my apps this week" with one `events_sql` call.

## Decisions (Ian, 2026-12-05)

1. `events_sql` sees every table of the app's D1 from the start, except the secret-holding ones
   (`api_tokens`, `device_pairings`, `owner_identities`, `sqlite_*`, `_cf_*`).
2. Better Everyday copies its learner events into `events` (and backfills the existing rows);
   `learner_events` stays for its current readers.
3. Events are kept forever; no retention pruning (only `purgeEvents` for explicit deletes).
