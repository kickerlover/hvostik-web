CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  legacy_envelope TEXT
);
CREATE INDEX sessions_device ON sessions (device_id);
CREATE UNIQUE INDEX sessions_pending_exchange ON sessions (device_id) WHERE legacy_envelope IS NOT NULL;

CREATE TABLE session_migration (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  legacy_until INTEGER NOT NULL
);
INSERT INTO session_migration VALUES (1, (unixepoch() + 30 * 86400) * 1000);
