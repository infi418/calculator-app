-- Calculator domain
-- id = UUID for each history row; created_by = users.id (UUID)

CREATE TABLE IF NOT EXISTS calculations (
  id         TEXT PRIMARY KEY,
  expression TEXT NOT NULL,
  result     TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- IAM domain (Sphere-style) with UUID primary keys.
-- users.id / roles.id / features.id are UUIDs.
-- users.username is what you type at login; roles.slug / features.key stay human-readable.

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  email         TEXT NOT NULL,
  name          TEXT,
  picture       TEXT,
  password_hash TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS roles (
  id          TEXT PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS features (
  id           TEXT PRIMARY KEY,
  key          TEXT NOT NULL UNIQUE,
  name         TEXT NOT NULL,
  description  TEXT NOT NULL,
  allow_read   INTEGER NOT NULL DEFAULT 1,
  allow_write  INTEGER NOT NULL DEFAULT 1,
  allow_update INTEGER NOT NULL DEFAULT 1,
  allow_delete INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS role_feature_actions (
  role_id     TEXT NOT NULL,
  feature_id  TEXT NOT NULL,
  action      TEXT NOT NULL CHECK (action IN ('read', 'write', 'update', 'delete')),
  updated_by  TEXT NOT NULL DEFAULT '',
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (role_id, feature_id, action),
  FOREIGN KEY (role_id) REFERENCES roles(id),
  FOREIGN KEY (feature_id) REFERENCES features(id)
);

CREATE TABLE IF NOT EXISTS user_role_bindings (
  user_id     TEXT NOT NULL,
  role_id     TEXT NOT NULL,
  assigned_by TEXT NOT NULL DEFAULT '',
  assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, role_id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (role_id) REFERENCES roles(id)
);

-- Stable seed UUIDs (also used by migrate script)
INSERT OR IGNORE INTO roles (id, slug, description) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'guest', 'Default role — change access from IAM → Roles'),
  ('a0000000-0000-4000-8000-000000000002', 'admin', 'Default elevated role — change access from IAM → Roles');

INSERT OR IGNORE INTO features (
  id, key, name, description, allow_read, allow_write, allow_update, allow_delete
) VALUES
  (
    'b0000000-0000-4000-8000-000000000001',
    'calculator',
    'Calculator',
    'Use the calculator, view/edit history, and clear history',
    1, 1, 1, 1
  ),
  (
    'b0000000-0000-4000-8000-000000000002',
    'iam',
    'IAM',
    'Manage users and role feature access',
    1, 1, 1, 1
  );

INSERT OR IGNORE INTO role_feature_actions (role_id, feature_id, action) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'read'),
  ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'write'),
  ('a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'read'),
  ('a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'write'),
  ('a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'update'),
  ('a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'delete'),
  ('a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002', 'read'),
  ('a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002', 'write'),
  ('a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002', 'update'),
  ('a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002', 'delete');
-- Who performed create/update/delete style changes (actor_id = users.id UUID).
CREATE TABLE IF NOT EXISTS audit_log (
  id          TEXT PRIMARY KEY,
  actor_id    TEXT NOT NULL,
  action      TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id   TEXT NOT NULL DEFAULT '',
  detail      TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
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
