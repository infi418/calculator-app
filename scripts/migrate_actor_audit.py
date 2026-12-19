#!/usr/bin/env python3
"""Add audit_log + assigned_by/updated_by columns to the local D1 SQLite file."""

from __future__ import annotations

import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DB_DIR = ROOT / "src/api/calculator/.wrangler/state/v3/d1/miniflare-D1DatabaseObject"


def find_db() -> Path:
    if not DB_DIR.is_dir():
        raise SystemExit(
            f"No local D1 dir at {DB_DIR}. Start once with: npm run py:dev"
        )
    files = [
        p
        for p in DB_DIR.glob("*.sqlite")
        if p.name != "metadata.sqlite" and not p.name.endswith("-shm")
    ]
    if not files:
        raise SystemExit("No local D1 SQLite file found.")
    return files[0]


def columns(conn: sqlite3.Connection, table: str) -> set[str]:
    rows = conn.execute(f"PRAGMA table_info({table})").fetchall()
    return {r[1] for r in rows}


def add_column(conn: sqlite3.Connection, table: str, ddl: str) -> None:
    col = ddl.split()[0]
    if col in columns(conn, table):
        print(f"  skip {table}.{col} (exists)")
        return
    conn.execute(f"ALTER TABLE {table} ADD COLUMN {ddl}")
    print(f"  add  {table}.{col}")


def main() -> None:
    db = find_db()
    print(f"Using: {db}")
    conn = sqlite3.connect(db)
    try:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS audit_log (
              id          TEXT PRIMARY KEY,
              actor_id    TEXT NOT NULL,
              action      TEXT NOT NULL,
              entity_type TEXT NOT NULL,
              entity_id   TEXT NOT NULL DEFAULT '',
              detail      TEXT NOT NULL DEFAULT '',
              created_at  TEXT NOT NULL DEFAULT (datetime('now'))
            );
            """
        )
        print("  audit_log ready")
        add_column(conn, "user_role_bindings", "assigned_by TEXT NOT NULL DEFAULT ''")
        add_column(
            conn,
            "user_role_bindings",
            "assigned_at TEXT NOT NULL DEFAULT (datetime('now'))",
        )
        add_column(conn, "role_feature_actions", "updated_by TEXT NOT NULL DEFAULT ''")
        add_column(
            conn,
            "role_feature_actions",
            "updated_at TEXT NOT NULL DEFAULT (datetime('now'))",
        )
        conn.commit()
    finally:
        conn.close()
    print("Done.")


if __name__ == "__main__":
    main()
