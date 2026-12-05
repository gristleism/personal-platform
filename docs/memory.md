# Memory: what agents know about Ian's history, with sources (design, not built)

Status: proposal for Ian's review (2026-12-05). Builds on the event log (`docs/event-log.md`,
v0.19.0) and the MCP gateway (`docs/mcp-gateway.md`, phase 2 writes in PR 33). Open questions at
the end.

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

1. **Nightly memory agent** (the main one). A scheduled Claude Code trigger in the cloud, at
   4 AM in Ian's time zone, with the gateway connector. Prompt in
   `packages/gateway/prompts/memory.nightly.md`. Each run:
   - `memory_runs_start` gets the per-app cursors and the open conflicts;
   - reads each app's new events with `gateway_events_recent {afterSeq}` (and `<app>_events_sql`
     or app read tools when it needs context: what item `itm_12` is);
   - reads the active memories about the same subjects (`memory_search {subject}`);
   - writes: new facts and preferences; `ended` on facts the events end (dose changed: end the old
     fact, write the new one); a day summary per app with activity; a week summary on Mondays;
     patterns only from at least 3 weeks of events; conflicts when the log disagrees with a
     `stated` memory;
   - `memory_runs_finish` moves the cursors to the last seq it read. A failed run leaves them,
     so the next run reads the same events again (writes are idempotent per source event + kind).
   Why a cloud trigger first: no new queue or token, it uses the same tools any session uses, and
   it runs whether or not the Mac is up. Later it can move to the Mac worker (subscription instead
   of cloud usage, local files) as a `memory.nightly` job, with no change to the tools.
2. **Any session, on demand.** When Ian says "remember that ..." or corrects something, the
   session calls `memory_note` / `memory_correct` with his words as the source. Claude should
   offer it ("Shall I remember that?") rather than save silently.
3. **App agents** (later). The Mac worker's jobs may read memory as context (for example Health's
   research agent knowing why an item was paused) and may write `observed` facts about their own
   work, through the gateway with a `gw_svc_` token.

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

Write (scope `memory`, see question 3):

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

1. Platform (`@platform/gateway`, one release): migration `0002_memory.sql` plus the platform's
   events table, the `memory/` module with the read tools and `memory_write`, `memory_note`,
   `memory_correct`, `memory_end`, `memory_retract`, run cursors, conflicts; the source check over
   the app bindings; tests in workerd (source check, Ian-outranks-agent, supersession chain,
   `asOf`, idempotent rewrite, read-only `memory_sql`).
2. personal-gateway: `platform:update`, apply the migration, `MEMORY_ENABLED=1` on staging.
3. The nightly prompt and the trigger: only `fact` and day `summary` at first, Better Everyday and
   Health, from seq 0 (about 500 events today).
4. After a week Ian reads the store (`memory_sql`), corrects what is off, and we decide on
   `pattern`, `preference`, week summaries and moving the run to the Mac.

Done when a fresh Claude session, asked "what changed in my stack and my learning this week and
why", answers from `memory_brief` with sources, and a correction Ian makes survives the next
nightly run.

## Open questions for Ian

1. **Where**: the gateway's D1 (recommended) or per app?
2. **Who makes them**: a nightly cloud trigger first (recommended), or a Mac worker job from the
   start?
3. **Writes on a read-only connection**: a separate `memory` scope so any connected Claude can
   save a note without the app-write grant of PR 33 (recommended), or memory writes behind `write`?
4. **Health**: in memory from the first run (recommended, left out of the brief unless asked), or
   later?
