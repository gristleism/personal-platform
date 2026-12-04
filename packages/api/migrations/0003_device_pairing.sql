-- Device pairing (@platform/contracts pairing.ts). The secret is stored only as a
-- SHA-256 hex hash; the code is the short value the owner approves.
-- status: pending -> approved -> claimed. Expiry is judged from expires_at.
CREATE TABLE device_pairings (
  id           TEXT PRIMARY KEY,
  code         TEXT NOT NULL,
  secret_hash  TEXT NOT NULL,
  device_name  TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'claimed')),
  created_at   TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  approved_at  TEXT,
  approved_by  TEXT,
  claimed_at   TEXT
);
CREATE UNIQUE INDEX idx_device_pairings_code ON device_pairings (code);
