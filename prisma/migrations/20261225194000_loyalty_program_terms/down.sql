-- Reverses 20261225194000_loyalty_program_terms. The name of the points is lost.
-- By hand: psql --single-transaction, as LOCK TABLE needs a transaction.
SET lock_timeout = '5s';

-- Before the check, so that nothing is published between the check and the change.
LOCK TABLE "loyalty"."program_versions" IN ACCESS EXCLUSIVE MODE;

-- Refuses once a version is published: its rewards would be lost, and a cancelled one would start on
-- its day.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "loyalty"."program_versions") THEN
    RAISE EXCEPTION 'loyalty holds published versions of the points program: cannot go down';
  END IF;
END $$;

REVOKE ALL ON TABLE "loyalty"."program_cancellations" FROM "mondapac_app";
REVOKE ALL ON TABLE "loyalty"."program_names" FROM "mondapac_app";
DROP TABLE "loyalty"."program_cancellations";
DROP TABLE "loyalty"."program_names";
DROP FUNCTION "loyalty"."guard_program_cancellation"();
ALTER TABLE "loyalty"."program_versions"
  DROP COLUMN "worse",
  DROP COLUMN "rewards",
  DROP COLUMN "expiry_months";
