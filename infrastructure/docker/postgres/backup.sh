#!/bin/sh
# Runs inside the postgres container; /backups is a folder of the computer it runs on.
#   create          write a backup, prove that it can be restored, then remove backups older than KEEP_DAYS (default 14)
#   check <file>    restore into a temporary database, count the rows and check the rules that keep customers apart
#   restore <file>  put the backup into the empty database nexora_restored; the running one is not touched
set -eu
export PGUSER="${POSTGRES_USER:-nexora}"
DB="${POSTGRES_DB:-nexora}"
cd /backups

# Number of rows in every table, one line per table.
counts() {
  psql -d "$1" -v ON_ERROR_STOP=1 -Atc "SELECT table_name || ' ' || (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.%I', table_name), false, true, '')))[1] FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY 1"
}
known() { case "$1" in */*|"") echo "Give the name of a file in the backups folder" >&2; exit 2;; esac; [ -f "$1" ] || { echo "Not found: $1" >&2; exit 2; }; }

check() {
  tmp="nexora_check_$$"
  trap 'dropdb --if-exists "$tmp"' EXIT
  createdb "$tmp"
  pg_restore --exit-on-error --dbname "$tmp" "$1"
  counts "$tmp" > "/tmp/$tmp"
  # Without these rules a restored database would show one customer's data to another.
  open=$(psql -d "$tmp" -Atc "SELECT count(*) FROM pg_class WHERE relname = 'businesses' AND relrowsecurity AND relforcerowsecurity")
  [ "$open" = 1 ] || { echo "Row-level security is missing in the restored database" >&2; exit 1; }
  echo "Checked $1: $(wc -l < "/tmp/$tmp") tables, $(awk '{n+=$2} END {print n}' "/tmp/$tmp") rows restored"
  rm -f "/tmp/$tmp"
}

case "${1:-}" in
  create)
    umask 077
    name="nexora-$(date -u +%Y%m%d-%H%M%S).dump"
    trap 'rm -f "$name.part"' EXIT
    pg_dump -Fc --file "$name.part" "$DB"
    pg_restore --list "$name.part" > /dev/null
    mv "$name.part" "$name"
    check "$name"
    find . -maxdepth 1 -name 'nexora-*.dump' -mtime "+${KEEP_DAYS:-14}" -delete
    echo "$name"
    ;;
  check) known "${2:-}"; check "$2" ;;
  restore)
    known "${2:-}"
    createdb nexora_restored
    pg_restore --exit-on-error --dbname nexora_restored "$2"
    echo "Restored $2 into nexora_restored. docs/RUNBOOK.md says how to switch to it."
    ;;
  *) echo "usage: backup.sh create | check <file> | restore <file>" >&2; exit 2 ;;
esac
