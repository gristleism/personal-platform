-- Queryable error log (GET /v1/errors) and cron heartbeat, so callers that
-- cannot read Workers Logs can still see failures and whether crons run.
-- Prune rows older than ERROR_RETENTION_DAYS (30) with pruneErrorsStatement from a cron.
CREATE TABLE error_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          TEXT NOT NULL,                 -- ISO UTC
  source      TEXT NOT NULL CHECK (source IN ('http', 'cron', 'queue', 'app')),
  request_id  TEXT,
  method      TEXT,
  route       TEXT,                          -- matched Hono route pattern, else the path
  status      INTEGER,
  message     TEXT NOT NULL,                 -- cut to 1 KB
  stack       TEXT,                          -- cut to 4 KB
  detail      TEXT CHECK (detail IS NULL OR json_valid(detail)),
  git_sha     TEXT
);
CREATE INDEX idx_error_log_at ON error_log (at);

-- One row per cron expression, upserted on every scheduled run.
-- last_error is the latest failure message, cleared by the next successful run.
CREATE TABLE cron_runs (
  cron         TEXT PRIMARY KEY,
  last_run_at  TEXT NOT NULL,
  last_ok_at   TEXT,
  last_error   TEXT
);
