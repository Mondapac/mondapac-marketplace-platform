SET lock_timeout = '5s';

-- The results go with the tables; the audit log, its seals and the log lines stay. A security event
-- `platform.audit.finding` and its alert also stay.
DROP TABLE "platform"."audit_check_requests";
DROP TABLE "platform"."audit_check_findings";
DROP TABLE "platform"."audit_check_runs";
