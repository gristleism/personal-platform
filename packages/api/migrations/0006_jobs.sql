-- Background jobs (@platform/api createJobRoutes; workers built on @platform/worker).
-- An app made from the template gets this file as 0006. An app that already has a
-- 0006 of its own copies it in as its next free number (e.g. Health: 0007_jobs.sql);
-- the platform's migrations are copied, never renamed in place.
--
-- 1. api_tokens gains the 'worker' kind (`<prefix>_wkr_...`, /v1/worker/jobs/* and
--    GET /v1/me only). SQLite cannot alter a CHECK, so the table is rebuilt with the
--    same columns. If the app's api_tokens has other kinds, add them to the list below
--    in its copy before applying it.
CREATE TABLE api_tokens_new (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('device', 'service', 'widget', 'worker')),
  token_hash    TEXT NOT NULL UNIQUE,        -- hex SHA-256 of the bearer token
  created_at    TEXT NOT NULL,
  last_used_at  TEXT,
  revoked_at    TEXT
);
INSERT INTO api_tokens_new (id, name, kind, token_hash, created_at, last_used_at, revoked_at)
  SELECT id, name, kind, token_hash, created_at, last_used_at, revoked_at FROM api_tokens;
DROP TABLE api_tokens;
ALTER TABLE api_tokens_new RENAME TO api_tokens;

-- 2. The queue. Timestamps are ISO-8601 UTC strings (toISOString), so they compare as text.
CREATE TABLE jobs (
  id            TEXT PRIMARY KEY,
  type          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'queued'
                CHECK (status IN ('queued', 'running', 'done', 'failed', 'cancelled')),
  input         TEXT NOT NULL CHECK (json_valid(input)),
  output        TEXT CHECK (output IS NULL OR json_valid(output)),
  error         TEXT,                        -- the last failure, kept when a retry succeeds later
  priority      INTEGER NOT NULL DEFAULT 0,  -- higher runs first
  attempts      INTEGER NOT NULL DEFAULT 0,  -- claims so far
  max_attempts  INTEGER NOT NULL DEFAULT 3,
  dedupe_key    TEXT,
  worker_id     TEXT,
  lease_until   TEXT,                        -- a running job whose lease passed can be claimed again
  progress      TEXT CHECK (progress IS NULL OR json_valid(progress)),
  created_at    TEXT NOT NULL,
  started_at    TEXT,
  finished_at   TEXT
);
-- Claim: the highest priority, oldest queued job (and expired running ones).
CREATE INDEX idx_jobs_claim ON jobs (status, priority DESC, created_at);
CREATE INDEX idx_jobs_created ON jobs (created_at);
-- At most one queued or running job per dedupe key.
CREATE UNIQUE INDEX idx_jobs_dedupe ON jobs (dedupe_key)
  WHERE dedupe_key IS NOT NULL AND status IN ('queued', 'running');
