-- Reverses 20261225188920_commission_change_notices. Refused once a start was recorded or a seller was told:
-- applying it again would tell every seller a second time.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "commission_payouts"."market_commission_starts", "notifications"."commission_change_notices" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "commission_payouts"."market_commission_starts")
    OR EXISTS (SELECT 1 FROM "notifications"."commission_change_notices") THEN
    RAISE EXCEPTION 'a commission change was announced: cannot go down';
  END IF;
END $$;

REVOKE ALL ON TABLE "notifications"."commission_change_notices" FROM "mondapac_app";
REVOKE ALL ON TABLE "commission_payouts"."market_commission_starts" FROM "mondapac_app";
DROP TABLE "notifications"."commission_change_notices";
DROP TABLE "commission_payouts"."market_commission_starts";
DROP INDEX "commission_payouts"."market_commission_versions_market_id_id_key";
COMMIT;
