-- Reverses 20261225186800_sellers_tax_registration_evidence. Lost: the settlements and deadlines, the
-- drafts, the admins' changes with their reasons, the log of the register's answers and the rows of
-- the evidence files (the files stay in object storage, unreadable without their rows: delete
-- the prefix sellers/tax-evidence/). A corrected period's old row would overlap its replacement, so
-- the old rows go; the corrected ones stay in force.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "sellers"."tax_evidence_files";
DROP TABLE "sellers"."tax_registration_changes";
DROP TABLE "sellers"."tax_registration_drafts";
DROP TABLE "sellers"."tax_registration_standings";
DROP TABLE "sellers"."register_check_log";
DROP FUNCTION "sellers"."tax_registration_reject_mutation"();

DROP TRIGGER "tax_registration_periods_guard" ON "sellers"."tax_registration_periods";
DROP FUNCTION "sellers"."tax_registration_periods_guard"();
DELETE FROM "sellers"."tax_registration_periods" WHERE "replaced_at" IS NOT NULL;
REVOKE UPDATE ("replaced_at", "replaced_by_period_id")
  ON TABLE "sellers"."tax_registration_periods" FROM "mondapac_app";
ALTER TABLE "sellers"."tax_registration_periods"
  ADD CONSTRAINT "tax_registration_periods_no_overlap_excl_v1" EXCLUDE USING gist (
    "market_id" WITH =, "seller_id" WITH =,
    tstzrange("valid_from", "valid_to", '[)') WITH &&);
ALTER TABLE "sellers"."tax_registration_periods"
  DROP CONSTRAINT "tax_registration_periods_no_overlap_excl",
  DROP CONSTRAINT "tax_registration_periods_replaced_check",
  DROP COLUMN "replaced_at",
  DROP COLUMN "replaced_by_period_id";
ALTER TABLE "sellers"."tax_registration_periods"
  RENAME CONSTRAINT "tax_registration_periods_no_overlap_excl_v1" TO "tax_registration_periods_no_overlap_excl";

ALTER TABLE "sellers"."register_checks"
  DROP CONSTRAINT "register_checks_register_registered_check",
  DROP COLUMN "register_registered",
  DROP COLUMN "register_registered_from",
  DROP COLUMN "register_answer_at";
