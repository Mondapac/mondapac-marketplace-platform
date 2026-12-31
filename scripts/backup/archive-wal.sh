#!/bin/sh
# PostgreSQL's archive_command (docker-compose.backup.yml): puts one finished piece of the change log
# (WAL) in the folder the backup container sends from. `archive-wal.sh %p %f`. Exit 0 only when the
# whole file is safe on the disk; on anything else PostgreSQL keeps its own copy and tries again.
set -eu
spool=/var/run/postgresql/wal-spool
[ -d "$spool" ] || mkdir -m 700 "$spool"
# Left from an attempt that was cut off after the rename: fine when it is the same file.
if [ -e "$spool/$2" ]; then
  exec cmp -s "$1" "$spool/$2"
fi
cp "$1" "$spool/.$2.tmp"
sync "$spool/.$2.tmp"
mv "$spool/.$2.tmp" "$spool/$2"
sync "$spool"
