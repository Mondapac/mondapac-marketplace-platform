#!/bin/sh
# PostgreSQL's archive_command (docker-compose.backup.yml): puts one finished piece of the change log
# (WAL) in the folder the backup container sends from. `archive-wal.sh %p %f`, run in the data folder.
# Exit 0 only when the whole file is safe on the disk; on anything else PostgreSQL keeps its own copy
# and tries again.
set -eu
# The name of this database in the storage. A restore gives the restored database a new one, so the
# changes of two databases never meet, not even when one of them started from the other.
if [ ! -s mondapac_backup_name ]; then
  printf '%s-%s' "$(date -u +%Y%m%dT%H%M%SZ)" "$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')" > mondapac_backup_name.tmp
  mv mondapac_backup_name.tmp mondapac_backup_name
  sync mondapac_backup_name
fi
spool=/var/run/postgresql/wal-spool/$(cat mondapac_backup_name)
[ -d "$spool" ] || (umask 077 && mkdir -p "$spool")
# Left from an attempt that was cut off after the rename: fine when it is the same file.
if [ -e "$spool/$2" ]; then
  exec cmp -s "$1" "$spool/$2"
fi
cp "$1" "$spool/.$2.tmp"
sync "$spool/.$2.tmp"
mv "$spool/.$2.tmp" "$spool/$2"
sync "$spool"
