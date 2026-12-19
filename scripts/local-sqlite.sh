#!/usr/bin/env bash
# Open / query the local D1 SQLite file used by `npm run py:dev`.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB_DIR="$ROOT/src/api/calculator/.wrangler/state/v3/d1/miniflare-D1DatabaseObject"

DB_FILE="$(
  find "$DB_DIR" -type f -name '*.sqlite' ! -name 'metadata.sqlite' 2>/dev/null \
    | head -n 1
)"

if [[ -z "${DB_FILE:-}" ]]; then
  echo "No local D1 SQLite file found."
  echo "Start the API once with: npm run py:dev   (or just npm run dev)"
  echo "Then apply schema if needed: npm run db:schema:local"
  exit 1
fi

echo "Using: $DB_FILE"
if [[ $# -eq 0 ]]; then
  exec sqlite3 "$DB_FILE"
fi
exec sqlite3 "$DB_FILE" "$@"
