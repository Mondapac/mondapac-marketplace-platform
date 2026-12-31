#!/usr/bin/env bash
# Tries the backups for real, on this computer and without AWS: a stand-in for S3 that refuses every
# deletion, a database, and what can happen to them. From the repository root, with Docker, in about eleven
# minutes (WAL-G looks once a minute whether a full backup is complete):
#   docker build -f scripts/backup/Dockerfile -t mondapac-backup:local .
#   scripts/backup/try/try.sh [dump]     (dump: a pg_dump -Fc of the platform; without it, a small database)
# It uses containers and volumes of its own (mondapac-backup-try*) and removes them at the end.
set -euo pipefail
cd "$(dirname "$0")/../../.."
volume() { export POSTGRES_DATA_VOLUME="mondapac-backup-try-$1"; }
files=(-f docker-compose.prod.yml -f docker-compose.backup.yml -f scripts/backup/try/compose.yml)
dc() {
  docker compose -p mondapac-backup-try --env-file scripts/backup/try/env "${files[@]}" "$@"
}
out=$(mktemp)
quiet() { "$@" > "$out" 2>&1 || { cat "$out"; exit 1; }; }
sql() { dc exec -T postgres psql -U postgres -d mondapac -qAtc "$1"; }
step() { printf '%s  %s\n' "$(date +%T)" "$1"; }
# A database without a dump: the one table a restore looks for, owned as in the platform
migrated() {
  sql 'create table public._prisma_migrations as select now() as finished_at'
  sql 'alter table public._prisma_migrations owner to mondapac_migrator'
}
# What the admin panel reads, when the database is from before that page
panel_tables() {
  [ "$(sql "select to_regclass('security.backup_runs') is null")" = t ] || return 0
  sql 'create schema if not exists security authorization mondapac_migrator'
  quiet dc exec -T postgres psql -U mondapac_migrator -d mondapac -v ON_ERROR_STOP=1 \
    < prisma/migrations/20261225197100_security_backup_reports/migration.sql
}
# reported <SQL about r, the newest run in the panel's log>
reported() {
  for _ in $(seq 20); do
    [ "$(sql "select $1 from security.backup_runs r order by finished_at desc limit 1")" = t ] && return
    sleep 1
  done
  fail "the panel's log does not end with: $1"
}
fail() { echo "FAILED: $1"; dc logs backup | tail -20; exit 1; }
now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
change() { sql "insert into life values ('$1')"; }
hand_over() { sql "select pg_logical_emit_message(true, 'try', 'x')" > /dev/null; sql 'select pg_switch_wal()' > /dev/null; }
count() { dc logs backup --no-log-prefix 2> /dev/null | grep -c "$1" || true; }
# wait_for <words in the log> <how many more than before> : nudges the log on, or a backup waits for a minute
wait_for() {
  local before=$2
  for _ in $(seq 60); do
    [ "$(count "$1")" -gt "$before" ] && return
    hand_over 2> /dev/null || true
    sleep 1
  done
  fail "no '$1'"
}
# ask <now|drill> <words that must come>
ask() {
  local before; before=$(count "$2")
  quiet dc exec -T backup backup "$1"
  wait_for "$2" "$before"
}
problems() { dc exec -T backup backup healthcheck || true; }
wait_db() { for _ in $(seq 60); do sql 'select 1' > /dev/null 2>&1 && return; sleep 1; done; fail 'no database'; }
name() { sql "select pg_read_file('mondapac_backup_name')"; }
refused() { # refused <words of the reason> <arguments of restore>
  local words=$1; shift
  if dc run --rm restore "$@" > "$out" 2>&1; then fail "restore $* was not refused"; fi
  grep -q "$words" "$out" || { cat "$out"; fail "restore $*: another reason"; }
}
# restored <volume> <what life must hold> <arguments of restore>: as the documentation says it
restored() {
  local to=$1 expect=$2; shift 2
  quiet dc stop postgres
  quiet dc exec -T backup backup flush
  quiet dc stop backup
  volume "$to"
  quiet dc run --rm restore "$@"
  local before; before=$(count '"backup.finished"')
  quiet dc up -d --no-build postgres backup
  wait_db
  [ "$(sql "select string_agg(word, ' ' order by word) from life")" = "$expect" ] ||
    fail "the restored database holds: $(sql "select string_agg(word, ' ') from life")"
  wait_for '"backup.finished"' "$before"
}
clean() {
  dc --profile restore down -v > "$out" 2>&1 || cat "$out"
  docker volume rm -f mondapac-backup-try-{first,second,third,fourth,new} > /dev/null
  rm -f "$out"
}
trap clean EXIT

step 'start the storage and a database'
volume first
quiet dc up -d --no-build storage storage-guard postgres
wait_db
if [ $# -gt 0 ]; then
  quiet dc exec -T postgres pg_restore -U postgres -d mondapac --exit-on-error < "$1"
else
  migrated
fi
sql 'create table public.life (word text)'
panel_tables
for _ in $(seq 30); do
  echo 's3.bucket.create -name mondapac-backups' | dc exec -T storage weed shell -master localhost:9333 2>&1 |
    grep -q 'created bucket' && break
  sleep 1
done

step 'the first full backup and the first drill'
quiet dc up -d --no-build backup
wait_for '"drill.finished"' 0
sleep 2
[ -z "$(problems)" ] || fail "not healthy: $(problems)"
first=$(name)
reported "kind = 'drill' and outcome = 'done' and not asked and bytes > 0 and last_change_at is not null"

step 'a change, then a mistake, then a nightly backup'
change a-kept
sleep 1; moment=$(now); sleep 2
change b-mistake
ask now '"backup.finished"'
reported "kind = 'backup' and outcome = 'done' and asked and backup_name is not null"

step 'the storage is away: changes wait, and are sent when it is back'
quiet dc stop storage-guard
hand_over
before=$(count sending-failed); wait_for sending-failed "$((before > 0 ? before - 1 : 0))"
quiet dc start storage-guard
quiet dc kill postgres # and the database stops without a goodbye
quiet dc up -d --no-build postgres
wait_db

step 'what a restore refuses'
refused 'never writes over a database' --latest
volume second
refused 'no backup from before that moment' --to 2020-01-01T00:00:00Z
refused 'not come yet' --to "$(date -u -d '+1 day' +%Y-%m-%dT%H:%M:%SZ)"
refused 'recovery target was reached' --to "$(now)"
refused 'is no moment' --to yesterday
volume first

step "a restore to $moment, just before the mistake"
restored second a-kept --to "$moment"
second=$(name)
[ "$(sql "select count(*) from security.backup_runs where kind = 'restore' and database_name = '$second'")" = 1 ] ||
  fail 'the restore is not in the log of the panel'
[ "$(sql "select database_name from security.backup_status")" = "$second" ] || fail 'the panel shows the old database'
[ "$second" != "$first" ] || fail 'the restored database has the old name'

step 'a second restore, of the restored database, right after a last change'
change c-order
volume third
refused 'name one of the databases' --latest
volume second
restored third 'a-kept c-order' --latest --database "$second"

step 'the same moment once more, from the first database'
restored fourth a-kept --to "$moment" --database "$first"
ask drill '"drill.finished"'

step 'PostgreSQL ran without handing over: the gap is noticed, and a full backup closes it'
before=$(count '"backup.finished"')
all=("${files[@]}"); files=(-f docker-compose.prod.yml -f scripts/backup/try/no-backup.yml)
quiet dc up -d --no-build postgres; wait_db
for _ in 1 2 3; do hand_over; done
sql checkpoint
files=("${all[@]}")
quiet dc up -d --no-build postgres; wait_db
wait_for 'backup.changes-missing' 0
wait_for '"backup.finished"' "$before"
ask drill '"drill.finished"'

step 'a new, empty database takes over: nothing of the old one gets into its backups'
quiet dc stop postgres
volume new
before=$(count '"drill.finished"')
quiet dc up -d --no-build postgres; wait_db
migrated
wait_for '"drill.finished"' "$before"

step 'the server came back from a copy of its disk: the database gets a new name'
old=$(name); before=$(count '"backup.finished"')
quiet dc stop postgres
quiet dc run --rm --no-deps --entrypoint sh postgres -c 'cd /var/lib/postgresql/data &&
  name=$(cat mondapac_backup_name) && rm -rf "/var/run/postgresql/wal-spool/${name:?}" && rm mondapac_backup_name'
quiet dc up -d --no-build postgres; wait_db
wait_for '"backup.finished"' "$before"
[ "$(name)" != "$old" ] || fail 'still the old name'
panel_tables

step 'a piece of the change log is missing in the storage: the drill notices, and the alarm would ring'
hand_over
piece=$(sql "select pg_logical_emit_message(true, 'try', 'y')" > /dev/null; sql 'select pg_walfile_name(pg_switch_wal())')
quiet dc exec -T backup backup flush
echo "fs.rm /buckets/mondapac-backups/database/$(name)/wal_005/$piece.zst" |
  dc exec -T storage weed shell -master localhost:9333 > /dev/null 2>&1
ask drill '"drill.failed"'
sleep 2
[[ "$(problems)" == *restore-drill-failed* ]] || fail "still healthy after a failed drill: $(problems)"
reported "kind = 'drill' and outcome = 'failed' and asked and failed_step = 'check'"

if dc logs storage-guard | grep REFUSED; then fail 'the backup container tried something the bucket refuses'; fi
step 'all good'
