-- Reverses 20261225194000_loyalty_program_terms. The rewards, the life of points, the name and every
-- cancellation are lost, and a cancelled version would start on its day: use it only while no version
-- is published.
SET lock_timeout = '5s';

REVOKE ALL ON TABLE "loyalty"."program_cancellations" FROM "mondapac_app";
REVOKE ALL ON TABLE "loyalty"."program_names" FROM "mondapac_app";
DROP TABLE "loyalty"."program_cancellations";
DROP TABLE "loyalty"."program_names";
DROP FUNCTION "loyalty"."guard_program_cancellation"();
ALTER TABLE "loyalty"."program_versions"
  DROP COLUMN "worse",
  DROP COLUMN "rewards",
  DROP COLUMN "expiry_months";
