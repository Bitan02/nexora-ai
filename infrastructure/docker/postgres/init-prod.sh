#!/bin/sh
# Runs once, when the database of a server is first created: the role that the app uses at run time.
set -eu
[ "${#APP_DB_PASSWORD}" -ge 16 ] || { echo "APP_DB_PASSWORD is too short" >&2; exit 1; }
psql -v ON_ERROR_STOP=1 -v pw="$APP_DB_PASSWORD" -U "$POSTGRES_USER" -d "$POSTGRES_DB" <<'SQL'
CREATE ROLE nexora_app LOGIN PASSWORD :'pw' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
SQL
