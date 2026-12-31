-- Reverses 20261225197100_security_backup_reports. The log of the runs is lost; no backup is. The backup
-- container goes on without the tables. A rollback of the release alone needs no down.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "security"."backup_status";
DROP TABLE "security"."backup_runs";
