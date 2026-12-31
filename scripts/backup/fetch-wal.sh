#!/bin/sh
# PostgreSQL's restore_command: `fetch-wal.sh %f %p`. PostgreSQL takes any small error as "there is no
# more" and opens the database there. So only WAL-G's own answer "it does not exist" (74) may say that;
# when the storage cannot be read, the restore must stop (a number above 125) and not end too early.
for wait in 2 10 0; do
  timeout 300 wal-g wal-fetch "$1" "$2"
  code=$?
  [ "$code" -eq 0 ] && exit 0
  [ "$code" -eq 74 ] && exit 1
  sleep "$wait"
done
exit 255
