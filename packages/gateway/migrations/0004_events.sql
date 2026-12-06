-- The event log (@platform/api events.ts; platform docs/event-log.md): append-only history of
-- what happened in this app, who did it (human, agent, system) and to which entity.
-- An app made from the template gets this file as 0007. An app that already has a 0007 of its
-- own copies it in as its next free number (e.g. Health: 0012_events.sql).
-- Written only through the @platform/api events helpers, in the same D1 batch as the change.
-- Rows are never updated (trigger); they are deleted only by purgeEvents(), which records an
-- events.purged row. No retention pruning: the log is kept.
CREATE TABLE events (
  seq          INTEGER PRIMARY KEY AUTOINCREMENT, -- arrival order; readers page with seq > cursor
  id           TEXT NOT NULL UNIQUE,              -- ULID, or the caller's id (idempotent retries)
  app          TEXT NOT NULL,                     -- the app's id, e.g. 'health'
  type         TEXT NOT NULL,                     -- dotted past tense: 'item.paused', 'job.completed'
  actor_kind   TEXT NOT NULL CHECK (actor_kind IN ('human', 'agent', 'system')),
  actor_id     TEXT NOT NULL,                     -- 'owner', 'worker:macmini-1', 'mcp:Claude', 'cron:*/5'
  via          TEXT NOT NULL CHECK (via IN ('app', 'api', 'mcp', 'worker', 'cron', 'queue')),
  entity_type  TEXT,                              -- 'item', 'topic', 'job', ...
  entity_id    TEXT,
  payload      TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload)),
  occurred_at  TEXT NOT NULL,                     -- ISO UTC; capped at 5 min ahead of recorded_at
  recorded_at  TEXT NOT NULL,                     -- ISO UTC, server clock
  local_date   TEXT NOT NULL,                     -- the owner's local date of occurred_at (YYYY-MM-DD)
  correlation  TEXT,                              -- request id, job id or MCP call that caused it
  caused_by    TEXT,                              -- id of the event that caused this one
  v            INTEGER NOT NULL DEFAULT 1         -- payload version of this type
);
CREATE INDEX idx_events_occurred ON events (occurred_at);
CREATE INDEX idx_events_type ON events (type, occurred_at);
CREATE INDEX idx_events_entity ON events (entity_type, entity_id, occurred_at);
CREATE INDEX idx_events_actor ON events (actor_kind, occurred_at);
CREATE INDEX idx_events_date ON events (local_date);

CREATE TRIGGER events_no_update BEFORE UPDATE ON events
BEGIN
  SELECT RAISE(ABORT, 'events are append-only');
END;
