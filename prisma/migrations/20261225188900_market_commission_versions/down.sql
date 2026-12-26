-- Reverses 20261225188900_market_commission_versions.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
-- Before the check, so that nothing is scheduled between the check and the change.
LOCK TABLE "commission_payouts"."market_commission_versions" IN ACCESS EXCLUSIVE MODE;

-- Refuses once a value was changed: the release before reads the Market file only and would go back to it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "commission_payouts"."market_commission_versions") THEN
    RAISE EXCEPTION 'commission_payouts.market_commission_versions holds versions: cannot go down';
  END IF;
END $$;

REVOKE ALL ON TABLE "commission_payouts"."market_commission_versions" FROM "mondapac_app";
DROP TABLE "commission_payouts"."market_commission_versions";
DROP FUNCTION "commission_payouts"."guard_market_commission_version"();
DROP FUNCTION "commission_payouts"."check_first_market_commission_version"();
COMMIT;
