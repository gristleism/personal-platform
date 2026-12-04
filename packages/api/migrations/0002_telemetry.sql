-- Telemetry points (POST /v1/telemetry, GET /v1/telemetry/summary).
-- Queryable fallback/companion to Analytics Engine.
CREATE TABLE telemetry_events (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  name   TEXT NOT NULL,
  value  REAL NOT NULL,
  tags   TEXT CHECK (tags IS NULL OR json_valid(tags)),
  at     TEXT NOT NULL
);
CREATE INDEX idx_telemetry_name_at ON telemetry_events (name, at);
CREATE INDEX idx_telemetry_at ON telemetry_events (at);
