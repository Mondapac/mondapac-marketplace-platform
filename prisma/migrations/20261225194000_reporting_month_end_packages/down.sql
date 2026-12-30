-- Reverses 20261225194000_reporting_month_end_packages. Refused once a package was made: the row is the only
-- record of its file, its checksum and its figures.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "reporting"."month_end_packages" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "reporting"."month_end_packages" WHERE "state" = 'ready') THEN
    RAISE EXCEPTION 'reporting.month_end_packages: a package was made; this migration cannot be reversed';
  END IF;
END; $$;

DROP TABLE "reporting"."month_end_packages";
DROP FUNCTION "reporting"."guard_month_end_package"();
DROP FUNCTION "reporting"."reject_month_end_truncate"();

COMMIT;
