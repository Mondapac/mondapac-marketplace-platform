-- Reverses 20261225190300_tax_own_registrations. Refused once a period was recorded: orders name it, and
-- it is the record of what Mondapac told the tax office. Until then only a prepared period is lost.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "tax"."own_registrations" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "tax"."own_registrations" WHERE "status" <> 'draft') THEN
    RAISE EXCEPTION 'tax.own_registrations: a period was recorded; this migration cannot be reversed';
  END IF;
END; $$;

DROP TABLE "tax"."own_registrations";
DROP FUNCTION "tax"."guard_own_registration"();

COMMIT;
