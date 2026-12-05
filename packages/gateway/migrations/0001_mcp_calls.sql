-- The gateway's audit log: one row per MCP tool call (docs/mcp-gateway.md).
-- Arguments are kept as a cut summary (long strings shortened), never results.
-- Rows older than AUDIT_RETENTION_DAYS (90) are pruned by the gateway's cron.
CREATE TABLE mcp_calls (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          TEXT NOT NULL,                 -- ISO UTC
  user_id     TEXT NOT NULL,                 -- e.g. github-7738663
  client_id   TEXT NOT NULL,
  client_name TEXT,
  tool        TEXT NOT NULL,                 -- the federated name, e.g. be_nav
  app         TEXT,                          -- the app's id; NULL for the gateway's own tools or an unknown tool
  access      TEXT CHECK (access IS NULL OR access IN ('read', 'write')),
  args        TEXT CHECK (args IS NULL OR json_valid(args)),
  ok          INTEGER NOT NULL CHECK (ok IN (0, 1)),
  error_code  TEXT,
  ms          INTEGER NOT NULL
);
CREATE INDEX idx_mcp_calls_at ON mcp_calls (at);
