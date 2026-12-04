-- Bearer tokens (@platform/api createTokenAuth). Only the SHA-256 hex hash of
-- a token is stored; the plaintext is returned once when it is minted.
-- Conventions: ids are TEXT, timestamps ISO-8601 UTC strings (toISOString), JSON as TEXT.
-- `kind` lists the kinds the app passes to createTokenAuth. An app with more
-- kinds (Better Everyday adds 'worker') rebuilds the table with a wider CHECK,
-- since SQLite cannot alter a CHECK constraint.
CREATE TABLE api_tokens (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('device', 'service')),
  token_hash    TEXT NOT NULL UNIQUE,        -- hex SHA-256 of the bearer token
  created_at    TEXT NOT NULL,
  last_used_at  TEXT,
  revoked_at    TEXT
);
