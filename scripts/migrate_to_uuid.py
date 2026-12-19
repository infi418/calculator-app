#!/usr/bin/env python3
"""Backfill local D1 SQLite to UUID primary keys (users, roles, features, calculations)."""

from __future__ import annotations

import sqlite3
import sys
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DB_DIR = ROOT / "src/api/calculator/.wrangler/state/v3/d1/miniflare-D1DatabaseObject"

ROLE_GUEST = "a0000000-0000-4000-8000-000000000001"
ROLE_ADMIN = "a0000000-0000-4000-8000-000000000002"
FEAT_CALC = "b0000000-0000-4000-8000-000000000001"
FEAT_IAM = "b0000000-0000-4000-8000-000000000002"

ROLE_ID_BY_SLUG = {"guest": ROLE_GUEST, "admin": ROLE_ADMIN}
FEAT_ID_BY_KEY = {"calculator": FEAT_CALC, "iam": FEAT_IAM}


def find_db() -> Path:
    files = sorted(
        p for p in DB_DIR.glob("*.sqlite") if p.name != "metadata.sqlite"
    )
    if not files:
        raise SystemExit(f"No local D1 sqlite under {DB_DIR}")
    return files[0]


def new_uuid() -> str:
    return str(uuid.uuid4())


def table_cols(conn: sqlite3.Connection, table: str) -> set[str]:
    rows = conn.execute(f"PRAGMA table_info({table})").fetchall()
    return {r[1] for r in rows}


def main() -> None:
    db = find_db()
    print(f"Migrating: {db}")
    conn = sqlite3.connect(db)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()

    # Already migrated?
    if "users" in [
        r[0]
        for r in cur.execute(
            "SELECT name FROM sqlite_master WHERE type='table'"
        ).fetchall()
    ]:
        cols = table_cols(conn, "users")
        if "username" in cols and "id" in cols:
            sample = cur.execute("SELECT id, username FROM users LIMIT 1").fetchone()
            if sample and len(sample["id"]) == 36 and "-" in sample["id"]:
                calc_cols = table_cols(conn, "calculations")
                if "id" in calc_cols:
                    calc_sample = cur.execute(
                        "SELECT id FROM calculations LIMIT 1"
                    ).fetchone()
                    if calc_sample is None or (
                        isinstance(calc_sample["id"], str)
                        and len(str(calc_sample["id"])) == 36
                    ):
                        print("Already on UUID schema — nothing to do.")
                        return

    old_users = cur.execute("SELECT * FROM users").fetchall() if _has(cur, "users") else []
    old_bindings = (
        cur.execute("SELECT * FROM user_role_bindings").fetchall()
        if _has(cur, "user_role_bindings")
        else []
    )
    old_rfa = (
        cur.execute("SELECT * FROM role_feature_actions").fetchall()
        if _has(cur, "role_feature_actions")
        else []
    )
    old_calcs = (
        cur.execute("SELECT * FROM calculations").fetchall()
        if _has(cur, "calculations")
        else []
    )

    # Drop old IAM + calculator tables (order matters for FKs)
    for table in (
        "role_feature_actions",
        "user_role_bindings",
        "features",
        "roles",
        "users",
        "calculations",
        "permissions",
        "role_permissions",
    ):
        cur.execute(f"DROP TABLE IF EXISTS {table}")

    # Recreate UUID schema
    iam_sql = (ROOT / "schema/iam.sql").read_text()
    calc_sql = (ROOT / "schema/calculator.sql").read_text()
    cur.executescript(iam_sql)
    cur.executescript(calc_sql)

    # Map old user id / username → new UUID
    user_map: dict[str, str] = {}
    for row in old_users:
        keys = set(row.keys())
        old_id = row["id"]
        if "username" in keys and row["username"]:
            username = row["username"]
            # If already UUID id, keep it
            if len(str(old_id)) == 36 and str(old_id).count("-") == 4:
                user_uuid = str(old_id)
            else:
                user_uuid = new_uuid()
        else:
            username = str(old_id)
            user_uuid = new_uuid()

        user_map[str(old_id)] = user_uuid
        user_map[username] = user_uuid

        cur.execute(
            "INSERT OR REPLACE INTO users "
            "(id, username, email, name, picture, password_hash, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))",
            (
                user_uuid,
                username,
                row["email"],
                row["name"],
                row["picture"] if "picture" in keys else "",
                row["password_hash"] if "password_hash" in keys else None,
                row["created_at"] if "created_at" in keys else None,
            ),
        )
        print(f"  user {username} → {user_uuid}")

    # Bindings
    for row in old_bindings:
        keys = set(row.keys())
        old_user = str(row["user_id"])
        user_uuid = user_map.get(old_user)
        if not user_uuid:
            continue
        if "role_id" in keys and row["role_id"]:
            role_id = row["role_id"]
            # if role_id was a slug in broken state, map it
            role_id = ROLE_ID_BY_SLUG.get(str(role_id), str(role_id))
        else:
            slug = str(row["role_slug"])
            role_id = ROLE_ID_BY_SLUG.get(slug)
            if not role_id:
                continue
        cur.execute(
            "INSERT OR IGNORE INTO user_role_bindings (user_id, role_id) VALUES (?, ?)",
            (user_uuid, role_id),
        )

    # Role feature actions (if old slug/key based)
    if old_rfa:
        # Clear seed then re-apply from old data when present
        cur.execute("DELETE FROM role_feature_actions")
        for row in old_rfa:
            keys = set(row.keys())
            if "role_id" in keys and "feature_id" in keys:
                role_id = str(row["role_id"])
                feature_id = str(row["feature_id"])
                role_id = ROLE_ID_BY_SLUG.get(role_id, role_id)
                feature_id = FEAT_ID_BY_KEY.get(feature_id, feature_id)
            else:
                role_id = ROLE_ID_BY_SLUG.get(str(row["role_slug"]))
                feature_id = FEAT_ID_BY_KEY.get(str(row["feature_key"]))
                if not role_id or not feature_id:
                    continue
            cur.execute(
                "INSERT OR IGNORE INTO role_feature_actions "
                "(role_id, feature_id, action) VALUES (?, ?, ?)",
                (role_id, feature_id, row["action"]),
            )
        # Ensure seed defaults still exist if empty
        count = cur.execute("SELECT COUNT(*) FROM role_feature_actions").fetchone()[0]
        if count == 0:
            cur.executescript(
                """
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
                """
            )

    # Calculations
    for row in old_calcs:
        keys = set(row.keys())
        old_id = row["id"]
        if isinstance(old_id, str) and len(old_id) == 36 and old_id.count("-") == 4:
            calc_uuid = old_id
        else:
            calc_uuid = new_uuid()
        old_by = str(row["created_by"]) if "created_by" in keys and row["created_by"] else ""
        created_by = user_map.get(old_by, "") if old_by else ""
        cur.execute(
            "INSERT OR REPLACE INTO calculations "
            "(id, expression, result, created_by, created_at) "
            "VALUES (?, ?, ?, ?, ?)",
            (
                calc_uuid,
                row["expression"],
                row["result"],
                created_by,
                row["created_at"],
            ),
        )
        print(f"  calc old={old_id} → {calc_uuid} by={created_by or 'unknown'}")

    conn.commit()
    conn.close()
    print("Done.")


def _has(cur: sqlite3.Cursor, table: str) -> bool:
    row = cur.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
        (table,),
    ).fetchone()
    return row is not None


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        raise
