-- Sign in with Apple owner binding (@platform/contracts appleAuth.ts). One row per
-- identity provider; the primary key means there can only ever be one Apple
-- owner. First verified sign-in wins (INSERT OR IGNORE). To unbind, delete the
-- row: DELETE FROM owner_identities WHERE provider = 'apple'.
-- No email or name is stored, only Apple's stable user id (`sub`).
CREATE TABLE owner_identities (
  provider  TEXT PRIMARY KEY,
  subject   TEXT NOT NULL,
  bound_at  TEXT NOT NULL
);
