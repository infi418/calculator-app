-- Calculator domain
-- id = UUID for each history row; created_by = users.id (UUID)

CREATE TABLE IF NOT EXISTS calculations (
  id         TEXT PRIMARY KEY,
  expression TEXT NOT NULL,
  result     TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
