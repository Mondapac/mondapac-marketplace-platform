#!/usr/bin/env bash
# Tries the backups for real, on this computer and without AWS: a stand-in for S3 that refuses every
# deletion, a database, a full backup, a restore drill, a restore to a moment, and what must be refused.
# From the repository root, with Docker, in about two minutes:
#   docker build -f scripts/backup/Dockerfile -t mondapac-backup:local .
#   scripts/backup/try/try.sh [dump]     (dump: a pg_dump -Fc of the platform; without it, a small database)
# It uses containers and volumes of its own (mondapac-backup-try*) and removes them at the end.
set -euo pipefail
cd "$(dirname "$0")/../../.."
export POSTGRES_DATA_VOLUME=mondapac-backup-try-first
dc() {
  docker compose -p mondapac-backup-try --env-file scripts/backup/try/env -f docker-compose.prod.yml \
    -f docker-compose.backup.yml -f scripts/backup/try/compose.yml "$@"
}
quiet() { "$@" > /tmp/backup-try.log 2>&1 || { cat /tmp/backup-try.log; exit 1; }; }
sql() { dc exec -T postgres psql -U postgres -d mondapac -qAtc "$1"; }
step() { printf '%s  %s\n' "$(date +%T)" "$1"; }
fail() { echo "FAILED: $1"; dc logs backup | tail -20; exit 1; }
log() { dc logs backup --no-log-prefix; }
# wait_for <words in the log> <how many times> <seconds>
wait_for() {
  for _ in $(seq "$3"); do
    [ "$(log | grep -c "$1")" -ge "$2" ] && return
    sleep 1
  done
  fail "no '$1' in $3 seconds"
}
wait_db() { for _ in $(seq 60); do sql 'select 1' > /dev/null 2>&1 && return; sleep 1; done; fail 'no database'; }
refused() { # refused <words of the reason> <arguments of restore>
  local words=$1; shift
  if dc run --rm restore "$@" > /tmp/backup-try.log 2>&1; then fail "restore $* was not refused"; fi
  grep -q "$words" /tmp/backup-try.log || { cat /tmp/backup-try.log; fail "restore $*: another reason"; }
}
clean() {
  quiet dc --profile restore down -v
  docker volume rm -f mondapac-backup-try-first mondapac-backup-try-second > /dev/null
}
trap clean EXIT

step 'start the storage and a database'
quiet dc up -d --no-build storage storage-guard postgres
wait_db
if [ $# -gt 0 ]; then
  quiet dc exec -T postgres pg_restore -U postgres -d mondapac --exit-on-error < "$1"
else
  sql "create table public._prisma_migrations as select now() as finished_at"
fi
sql 'create table public.life (word text)'
for _ in $(seq 30); do
  echo 's3.bucket.create -name mondapac-backups' | dc exec -T storage weed shell -master localhost:9333 2>&1 |
    grep -q 'created bucket' && break
  sleep 1
done

step 'the first full backup and the first drill'
quiet dc up -d --no-build backup
wait_for '"backup.finished"' 1 150
wait_for '"drill.finished"' 1 60
dc exec -T backup backup healthcheck || fail 'not healthy'

step 'a change, then a mistake'
sql "insert into life values ('kept')"
sleep 1; before=$(date -u +%Y-%m-%dT%H:%M:%SZ); sleep 2
sql 'drop table life; select pg_switch_wal()' > /dev/null

step 'the storage is away: changes wait, and are sent when it is back'
quiet dc stop storage-guard
sql "select pg_logical_emit_message(true, 'try', 'x'); select pg_switch_wal()" > /dev/null
wait_for 'backup.sending-failed' 1 90
quiet dc start storage-guard
quiet dc kill postgres # and the database stops without a goodbye
quiet dc up -d --no-build postgres
wait_db
sql "select pg_logical_emit_message(true, 'try', 'x'); select pg_switch_wal()" > /dev/null
for _ in $(seq 60); do
  [ -z "$(dc exec -T postgres ls /var/run/postgresql/wal-spool)" ] && break
  sleep 1
done
[ -z "$(dc exec -T postgres ls /var/run/postgresql/wal-spool)" ] || fail 'changes were not sent'

step 'what a restore refuses'
refused 'never writes over a database' --latest
export POSTGRES_DATA_VOLUME=mondapac-backup-try-second
refused 'no backup from before that moment' --to 2020-01-01T00:00:00Z
refused 'not come yet' --to "$(date -u -d '+1 day' +%Y-%m-%dT%H:%M:%SZ)"
refused 'recovery target was reached' --to "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
refused 'is no moment' --to yesterday

step "a restore to $before, just before the mistake"
quiet dc stop backup postgres
quiet dc run --rm restore --to "$before"
quiet dc up -d --no-build postgres backup
wait_db
[ "$(sql 'select word from life')" = kept ] || fail 'the restored database does not hold the change'

step 'the restored database is backed up again, and a drill reads it'
sql "insert into life values ('after')"
quiet dc exec -T backup backup now
wait_for '"backup.finished"' 2 150
quiet dc exec -T backup backup drill
wait_for '"drill.finished"' 2 60

step 'a piece of the change log is missing: the drill must notice'
sql "insert into life values ('lost')"
piece=$(sql 'select pg_walfile_name(pg_switch_wal())')
sleep 5
system=$(sql 'select system_identifier from pg_control_system()')
echo "fs.rm /buckets/mondapac-backups/database/$system/wal_005/$piece.zst" |
  dc exec -T storage weed shell -master localhost:9333 > /dev/null 2>&1
quiet dc exec -T backup backup drill
wait_for '"drill.failed"' 1 60

if dc logs storage-guard | grep REFUSED; then fail 'the backup container tried something the bucket refuses'; fi
step 'all good'
