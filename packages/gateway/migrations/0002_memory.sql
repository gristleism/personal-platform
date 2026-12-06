-- Agent memory (docs/memory.md): short statements about Ian's history with their sources.
-- Text never changes; corrections supersede. Only status, status_at, status_reason,
-- superseded_by and valid_to are ever updated.
CREATE TABLE memories (
  seq            INTEGER PRIMARY KEY AUTOINCREMENT,
  id             TEXT NOT NULL UNIQUE,
  kind           TEXT NOT NULL CHECK (kind IN ('fact', 'preference', 'pattern', 'summary', 'note')),
  text           TEXT NOT NULL CHECK (length(text) <= 500),
  apps           TEXT NOT NULL CHECK (json_valid(apps)),   -- JSON array of app ids
  subject_app    TEXT,
  subject_type   TEXT,
  subject_id     TEXT,
  period         TEXT,                                      -- summaries: '2026-12-05' or '2026-W49'
  valid_from     TEXT NOT NULL,                             -- owner's local dates
  valid_to       TEXT,
  confidence     TEXT NOT NULL CHECK (confidence IN ('stated', 'observed', 'inferred')),
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended', 'superseded', 'retracted')),
  superseded_by  TEXT,
  author         TEXT NOT NULL,                             -- 'owner' or 'agent:<job id or client>'
  model          TEXT,
  client         TEXT,
  job_id         TEXT,                                      -- the nightly job that wrote it
  created_at     TEXT NOT NULL,
  status_at      TEXT,
  status_reason  TEXT
);
CREATE INDEX idx_memories_status ON memories (status, kind);
CREATE INDEX idx_memories_subject ON memories (subject_app, subject_type, subject_id);
CREATE INDEX idx_memories_valid ON memories (valid_from, valid_to);

CREATE TABLE memory_sources (
  memory_id         TEXT NOT NULL REFERENCES memories (id),
  pos               INTEGER NOT NULL,
  app               TEXT,          -- an event in that app's log
  event_id          TEXT,
  source_memory_id  TEXT,          -- or another memory
  said              TEXT,          -- or Ian's words
  said_at           TEXT,
  PRIMARY KEY (memory_id, pos)
);
CREATE INDEX idx_memory_sources_event ON memory_sources (app, event_id);

CREATE VIRTUAL TABLE memories_fts USING fts5(text, content='memories', content_rowid='seq');
CREATE TRIGGER memories_fts_insert AFTER INSERT ON memories
BEGIN INSERT INTO memories_fts (rowid, text) VALUES (new.seq, new.text); END;

-- Text is immutable: only the status columns may change.
CREATE TRIGGER memories_text_fixed BEFORE UPDATE OF id, kind, text, apps, subject_app, subject_type, subject_id,
  period, valid_from, confidence, author, created_at ON memories
BEGIN SELECT RAISE(ABORT, 'memory text is immutable: supersede it'); END;

-- Last event seq the nightly run has read, per app.
CREATE TABLE memory_cursors (
  app     TEXT PRIMARY KEY,
  seq     INTEGER NOT NULL,
  job_id  TEXT,
  at      TEXT NOT NULL
);

-- One row per applied nightly job: makes a retried apply write nothing.
CREATE TABLE memory_runs (
  job_id      TEXT PRIMARY KEY,
  applied_at  TEXT NOT NULL,
  model       TEXT,
  result      TEXT NOT NULL CHECK (json_valid(result))
);

-- The log disagrees with something Ian said: a question for him.
CREATE TABLE memory_conflicts (
  id          TEXT PRIMARY KEY,
  memory_id   TEXT,
  text        TEXT NOT NULL,
  sources     TEXT NOT NULL CHECK (json_valid(sources)),
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'answered', 'resolved')),
  answer      TEXT,
  created_at  TEXT NOT NULL,
  answered_at TEXT
);
