# Memory: what agents know about Ian's history, with sources (design, not built)

Status: agreed with Ian on 2026-12-05 (decisions at the end). Builds on the event log
(`docs/event-log.md`, v0.19.0) and the MCP gateway (`docs/mcp-gateway.md`, phase 2 writes since
v0.21.0).

## Goal

Any Claude session connected to the gateway (claude.ai, Claude Code, a scheduled agent, the Mac
worker) starts out knowing what matters about Ian's history across his apps, without reading the
raw log every time: "magnesium moved to bedtime on 20 Nov because it made him drowsy", "skips
Wednesday workouts", "the ikebana topic stalled for a week in November when the Mac was offline".
Every memory says where it came from, so it can be checked, corrected and rebuilt.

Not goals: replacing the event log (it stays the record; memory is derived from it and never edits
it), replacing app state (the current dose is in Health's `items`, not in a memory), or Claude's
own per-product memory in claude.ai (that is not shared with the Mac or scheduled agents and cannot
cite sources; this is).

## What a memory is

A short statement in plain words, written by an agent or told by Ian, that holds over a period,
with the events it rests on.

| Field | Meaning |
| - | - |
| `id` | `mem_<ulid>` |
| `kind` | `fact` (a state with a period: "takes 400 mg magnesium at bedtime"), `preference` ("wants reviews short on weekdays"), `pattern` (a regularity across many events: "skips Wednesday workouts"), `summary` (one local day or ISO week, one app or all), `note` (anything Ian tells an agent to remember) |
| `text` | One to three sentences, at most 500 characters, Ian's words where he gave them |
| `apps` | The apps it is about (`["health"]`, `["better-everyday", "health"]`); filters and privacy go by this |
| `subject` | Optional entity it is about, as in the log: `{app, type, id}` (`health/item/itm_12`) |
| `valid_from`, `valid_to` | The period it held in the owner's local dates; `valid_to` null = still true |
| `confidence` | `stated` (Ian said it), `observed` (read straight from events), `inferred` (a pattern or a guess at a reason) |
| `status` | `active`, `ended` (was true, no longer: a dose changed), `superseded` (replaced by a corrected one, `superseded_by`), `retracted` (was wrong, or Ian asked to forget) |
| `sources` | At least one: an event (`{app, eventId}`), another memory (`{memoryId}`, for summaries built from summaries), or Ian's words (`{said: "...", at, client}`) |
| `author` | `agent:<run id>` or `owner` (via a session where Ian said it), model, client |
| `created_at` | Server time |

Rules:

- **No memory without a source.** The write tool checks that every cited event exists (it asks the
  app over the same binding) and refuses the memory otherwise.
- **Immutable text.** A correction is a new memory that supersedes the old one; the old one stays,
  marked, so "what did we believe on 1 Dec" can still be answered.
- **Ian outranks agents.** An agent may not supersede or retract a `stated` memory or one authored
  by `owner`. When the log contradicts one, the agent writes a `conflict` (below) for Ian instead.
- **Small and few.** A memory is worth keeping when a future session would otherwise have to dig
  for it or ask Ian. Single events ("checked off magnesium today") are not memories; the log has
  them.
- **No web text.** Memories are written from events, which already carry no fetched web text, and
  from what Ian says. Titles are fine; quotes from sources are not (prompt injection stays out of
  the one place every session reads first).

## Where memories live: the gateway's D1

Recommended: tables in the gateway's own D1 (`personal-gateway-staging`, next to `mcp_calls`),
code in `@platform/gateway` (a `memory/` module, tests here, deployed by personal-gateway).

- Memories cross apps ("a hard training week and a missed learning streak in the same days"), and
  the gateway is already the one place that sees every app.
- Unlike events, a memory does not have to commit with an app's change: it is derived later, so
  the reason the log lives in each app's D1 does not apply.
- Apps stay unchanged. An app that wants its own memories in its own UI later can read them from
  the gateway, or the tables can move into a small `memory` Worker behind the gateway without
  changing the tools.
- One place to forget something: a retraction is one write, not one per app.

Per-app memory tables were the alternative: they would keep Health memories inside Health's
database, but cross-app memories would have no home and every app would need the same migration,
tools and agent.

### Tables (`@platform/gateway` migration `0002_memory.sql`)

```sql
CREATE TABLE memories (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('fact','preference','pattern','summary','note')),
  text TEXT NOT NULL CHECK (length(text) <= 500),
  apps TEXT NOT NULL CHECK (json_valid(apps)),         -- JSON array of app ids
  subject_app TEXT, subject_type TEXT, subject_id TEXT,
  period TEXT,                                         -- summaries: '2026-12-05' or '2026-W49'
  valid_from TEXT NOT NULL, valid_to TEXT,             -- owner's local dates
  confidence TEXT NOT NULL CHECK (confidence IN ('stated','observed','inferred')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended','superseded','retracted')),
  superseded_by TEXT,
  author TEXT NOT NULL, model TEXT, client TEXT,
  created_at TEXT NOT NULL, status_at TEXT, status_reason TEXT
);
CREATE TABLE memory_sources (                          -- one row per citation
  memory_id TEXT NOT NULL REFERENCES memories(id),
  app TEXT, event_id TEXT,                             -- an event
  source_memory_id TEXT,                               -- or another memory
  said TEXT, said_at TEXT                              -- or Ian's words
);
CREATE VIRTUAL TABLE memories_fts USING fts5(text, content='memories', content_rowid='seq');
CREATE TABLE memory_cursors (app TEXT PRIMARY KEY, seq INTEGER NOT NULL, run_id TEXT, at TEXT NOT NULL);
CREATE TABLE memory_runs (id TEXT PRIMARY KEY, started_at TEXT, finished_at TEXT, model TEXT,
  from_seq TEXT, to_seq TEXT, created INTEGER, ended INTEGER, conflicts INTEGER, error TEXT);
CREATE TABLE memory_conflicts (id TEXT PRIMARY KEY, memory_id TEXT, text TEXT NOT NULL,
  sources TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL, answer TEXT);
```

Only `status`, `status_at`, `status_reason`, `superseded_by` and `valid_to` ever change on a
memory row. The gateway also takes the platform's `0007_events.sql` as its own `events` table, and
every memory write records `memory.created|ended|superseded|retracted` and
`memory.conflict_raised|answered` there, so the memory system's own history is in the same log
the rest of the system uses (and in `gateway_events_sql`).

## How memories are made

Three producers, all writing through the same gateway tools, so they can be swapped:

1. **Nightly memory job on the Mac(s)** (the main one; Ian, 2026-12-05). The gateway gets the
   platform job queue (`0006_jobs.sql` as its `0003_jobs.sql`, `createJobRoutes` at
   `/v1/worker/jobs`, `gw_wkr_` worker tokens) and a cron that enqueues one `memory.nightly`
   job per local date from 4 AM (an hourly cron; a date that had a run gets none). Any Mac running the memory
   worker can claim it; the lease makes sure only one does, so a second Mac is a spare, not a
   duplicate. The worker is generic platform code (`@platform/gateway/memoryWorker`, on
   `@platform/worker`'s `createWorker` + `runClaude`, the Claude subscription, no API key);
   personal-gateway holds a small `worker/` package that installs the Agent SDK, its `.env` and
   the LaunchAgent. Each run:
   - the worker (not Claude) asks the gateway for the run context
     (`GET /v1/memory/context`: per-app cursors, open conflicts and every active memory, Ian's
     `stated` ones and "do not remember" notes among them) and each app's new events (`GET /v1/memory/events?app=&afterSeq=`,
     read over the bindings, 2,000 at most per app per run, oldest first), plus the active
     memories about the subjects those events touch, and writes them as files in the job folder;
   - Claude (Read and Write only: no web, no MCP, no shell; the worker token never reaches it)
     reads the files and writes `out/memories.json`: new memories with their sources, `end`s on
     facts the events end (dose changed: end the old fact, write the new one), a day summary per
     app with activity, a week summary on Mondays, patterns only from at least 3 weeks of events,
     and conflicts when the log disagrees with a `stated` memory; prompt in
     `packages/gateway/prompts/memory.nightly.md`;
   - the worker checks the file against the contract and posts it to
     `POST /v1/memory/apply {jobId, ops, cursors}`; the gateway checks every source (each cited
     event must exist in its app's log, asked over the binding), applies the ops in one
     D1 batch with the cursor moves, idempotent per job (a retried job re-applies nothing), and
     the job completes. A failed run moves no cursor, so the next one reads the same events.
   Why the Mac: it is the subscription, it already runs Ian's jobs, and Claude there works only on
   files the worker prepared. The cost is that memory waits when no Mac is up; the job stays
   queued and the next night's run catches up from the cursor.
2. **Any session, on demand.** When Ian says "remember that ..." or corrects something, the
   session calls `memory_note` / `memory_correct` with his words as the source. Claude should
   offer it ("Shall I remember that?") rather than save silently.
3. **App agents** (later). The Mac worker's jobs may read memory as context (for example Health's
   research agent knowing why an item was paused) and may write `observed` facts about their own
   work, through the gateway with a `gw_svc_` token. The memory worker itself never calls the
   MCP tools; it uses the gateway's HTTP routes with its worker token.

## How agents use and correct them (gateway tools)

Read (scope `read`):

- `memory_brief {apps?, limit?}`: what a session should know at the start: active `stated` and
  `preference` memories, current facts, the last week summary per app, open conflicts. Ordered by
  kind then recency, capped at about 4 KB. The gateway's MCP `instructions` tell clients to call it
  first.
- `memory_search {q?, apps?, kind?, subject?, asOf?, includeInactive?, limit?}`: FTS over the
  text plus filters; `asOf` answers "what was true on that date".
- `memory_get {id}`: one memory with its sources expanded (the events fetched from their apps)
  and its chain of supersessions.
- `memory_sql {sql}`: read-only SQL over the memory tables, same guard as `events_sql`.

Write (scope `mcp:memory`, Ian 2026-12-05: its own grant, offered by default on the consent
page as "Save memories, with their sources", so a connection without `mcp:write` can still save
a note; `mcp:write` implies it):

- `memory_write {kind, text, apps, subject?, validFrom, validTo?, confidence, sources}` (agents).
- `memory_note {text, apps?, subject?, said}` (Ian's words; confidence `stated`, author `owner`).
- `memory_correct {id, text, reason, said?}`: new memory superseding the old one.
- `memory_end {id, validTo, sources}`: the fact stopped being true.
- `memory_retract {id, reason}`: it was wrong, or "forget this". Retracted text stays readable
  only through `memory_get` with `includeRetracted`, so it is not served again.
- `memory_conflict_answer {id, answer}`: Ian settles a conflict; the agent acts on it next run.

## Provenance and privacy

- Every memory cites events (by app and id) or Ian's words; `memory_get` shows them. Because
  memories are derived, the whole store can be dropped and rebuilt by running the agent over the
  log from seq 0, keeping only the `stated` ones.
- When an app purges events (`events.purged`, e.g. Better Everyday's purge of an archived topic),
  the next run retracts memories whose only sources were in the purged set (it sees the purge
  event and the cited ids no longer resolve), and the purge reason goes into `status_reason`.
- "Forget X" retracts the memories and adds a `note` that says what not to remember ("do not keep
  memories about item X"), which the agent reads in its brief, so it is not derived again.
- Health is the most sensitive app. Memories carry `apps`, every read tool takes an `apps` filter,
  and `memory_brief` leaves Health out unless asked (`apps` includes `health`) or the session is
  already using Health tools. Health memories hold what the log already says, never more detail
  (no values from Apple Health; the log carries none).
- Reads and writes are in the gateway's `mcp_calls` audit, and writes in its `events`.

## Phase 1 (small)

1. Platform (`@platform/gateway`, one release): migrations `0002_memory.sql`, `0003_jobs.sql`
   and `0004_events.sql` (the platform's tables); the `memory/` module: the read tools, the
   write tools, the `mcp:memory` scope, the source check over the app bindings, the worker routes
   (`/v1/memory/context`, `/events`, `/apply`), the 4 AM cron; `memoryWorker` and the prompt.
   Tests in workerd (source check, Ian-outranks-agent, supersession chain, `asOf`, idempotent
   apply, cursors only move on success, read-only `memory_sql`) and the worker against a fake
   gateway and a stand-in `query`.
2. personal-gateway: `platform:update`, apply the migrations on staging, `MEMORY_ENABLED=1`, a
   `worker/` package; Ian mints a `gw_wkr_` token and installs the LaunchAgent on the Mac (once,
   like Health's worker).
3. First runs: only `fact` and day `summary`, Better Everyday and Health, from seq 0.
4. After a week Ian reads the store (`memory_sql`), corrects what is off, and we decide on
   `pattern`, `preference` and week summaries.

Done when a fresh Claude session, asked "what changed in my stack and my learning this week and
why", answers from `memory_brief` with sources, and a correction Ian makes survives the next
nightly run.

## As built (phase 1, v0.24.0)

- Contract `@platform/contracts` `memory.ts` (`MCP_MEMORY_SCOPE`, `Memory`, `MemoryInput`,
  `MemorySource`, `MemoryOp`, `MemoryContext`, `MemoryApplyRequest`/`Result`, ...).
- `@platform/gateway`: `src/memory.ts` (the store and its rules), `src/memoryTools.ts` (the ten
  tools; `memory_sql` reads only the memory tables), `src/memoryRoutes.ts` (tokens `gw_dev_`,
  `gw_svc_`, `gw_wkr_` with the platform token kit, the job queue at `/v1/jobs` and
  `/v1/worker/jobs`, `/v1/memory/context|events|apply`, `enqueueMemoryRun`),
  `src/memoryWorker.ts` (`createMemoryJob`, `runMemoryWorker`), `prompts/memory.nightly.md`,
  migrations `0002_memory.sql`, `0003_jobs.sql`, `0004_events.sql`.
- Off unless the gateway's `MEMORY_ENABLED=1`. With it: the `mcp:memory` scope is offered (ticked
  by default), the tools are listed, `/v1/*` answers, and the cron queues the nightly run. An app
  binding with `privateMemory: true` stays out of `memory_brief` unless asked. An app binding with
  `memory: "none"` (an app holding other people's details, such as a CRM) is left out of memory
  entirely: the memory worker never reads its events (no cursor, not in `/v1/memory/context`),
  its events cannot be sources, and a memory naming it in `apps` or `subject` is refused.
- The ops a run may send: `create`, `end`, `supersede` (agents' own memories only), `conflict`,
  `resolve_conflict` (after Ian answered with `memory_conflict_answer`). Refused ops are listed in
  the result and skipped; the rest apply.

## Decisions (Ian, 2026-12-05)

1. Memories live in the gateway's D1.
2. The Mac(s) make them: a nightly job on the gateway's own queue, claimed by a memory worker.
3. Saving a memory is its own scope (`mcp:memory`), separate from app writes.
4. Health is in memory from the first run; `memory_brief` leaves it out unless asked.
