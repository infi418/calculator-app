-- Append-only identity / calculator archives (user UUID preserved for joins).

CREATE TABLE IF NOT EXISTS users_history (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  username   TEXT NOT NULL,
  email      TEXT NOT NULL,
  name       TEXT NOT NULL DEFAULT '',
  event      TEXT NOT NULL,
  actor_id   TEXT NOT NULL DEFAULT '',
  detail     TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS calculations_history (
  id                  TEXT PRIMARY KEY,
  calculation_id      TEXT NOT NULL,
  expression          TEXT NOT NULL,
  result              TEXT NOT NULL,
  created_by          TEXT NOT NULL,
  created_by_username TEXT NOT NULL DEFAULT '',
  created_by_email    TEXT NOT NULL DEFAULT '',
  created_by_name     TEXT NOT NULL DEFAULT '',
  original_created_at TEXT NOT NULL DEFAULT '',
  archived_by         TEXT NOT NULL DEFAULT '',
  archive_reason      TEXT NOT NULL DEFAULT '',
  archived_at         TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_users_history_user_id
  ON users_history (user_id, created_at);

CREATE INDEX IF NOT EXISTS idx_calculations_history_created_by
  ON calculations_history (created_by, archived_at);

CREATE INDEX IF NOT EXISTS idx_calculations_history_calc_id
  ON calculations_history (calculation_id);
