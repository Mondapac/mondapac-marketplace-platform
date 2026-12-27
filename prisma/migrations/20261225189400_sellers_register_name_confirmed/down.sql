-- Reverts 20261225189400_sellers_register_name_confirmed. Lost: which names came from the register, so
-- they can no longer be found when the register withdraws them. Delete them first (admin panel, "Delete
-- the registered name"), or keep the list; the names themselves stay in the drafts and revisions.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

REVOKE UPDATE ("content_ciphertext", "content_hash", "business_name_from_register")
  ON "sellers"."business_file_revisions" FROM "mondapac_app";
DROP TRIGGER "business_file_revisions_content_immutable" ON "sellers"."business_file_revisions";
DROP FUNCTION "sellers"."business_file_revisions_guard_content"();

ALTER TABLE "sellers"."register_checks"
  DROP CONSTRAINT "register_checks_shown_name_hash_check",
  DROP COLUMN "shown_name_hash";
ALTER TABLE "sellers"."business_file_revisions"
  DROP CONSTRAINT "business_file_revisions_register_name_check",
  DROP COLUMN "business_name_from_register";
ALTER TABLE "sellers"."seller_files"
  DROP CONSTRAINT "seller_files_register_name_check",
  DROP COLUMN "business_name_from_register";

COMMIT;
