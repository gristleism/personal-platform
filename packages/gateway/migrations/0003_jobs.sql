-- The platform's token table (@platform/api 0001 + the worker kind of 0006), for the memory worker's token.
CREATE TABLE api_tokens (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('device', 'service', 'widget', 'worker')),
  token_hash    TEXT NOT NULL UNIQUE,        -- hex SHA-256 of the bearer token
  created_at    TEXT NOT NULL,
  last_used_at  TEXT,
  revoked_at    TEXT
);

-- The platform job queue (@platform/api 0006_jobs.sql).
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
