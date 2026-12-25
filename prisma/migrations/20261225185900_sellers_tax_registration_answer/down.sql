-- Reverts 20261225185900_sellers_tax_registration_answer. The answers of drafts and revisions are
-- lost; the tax periods written by approvals stay. A draft that lacks only the answer reads complete
-- again, as the version before judges it. Whether a Market needs the business identifier is
-- configuration, not data, so a draft without one stays incomplete until its next save corrects it.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

UPDATE "sellers"."seller_files" f
   SET "draft_complete" = true
 WHERE NOT f."draft_complete"
   AND f."registered_for_indirect_tax" IS NULL
   AND f."approved_revision_id" IS NULL
   AND f."store_name" IS NOT NULL
   AND f."business_name_ciphertext" IS NOT NULL
   AND f."phone_ciphertext" IS NOT NULL
   AND f."address_ciphertext" IS NOT NULL
   AND f."operating_timezone" IS NOT NULL
   AND f."identifier_index" IS NOT NULL
   AND f."draft_slug" IS NOT NULL
   AND EXISTS (
         SELECT 1 FROM "sellers"."seller_activity_requests" r
          WHERE r."market_id" = f."market_id" AND r."seller_id" = f."seller_id"
       );

-- The version before knows no such flag.
DELETE FROM "sellers"."admin_flags" WHERE "code" = 'tax-registration-missing';
ALTER TABLE "sellers"."admin_flags" DROP CONSTRAINT "admin_flags_code_check";
ALTER TABLE "sellers"."admin_flags"
  ADD CONSTRAINT "admin_flags_code_check" CHECK ("code" IN ('identifier-claim-conflict'));

ALTER TABLE "sellers"."business_file_revisions"
  DROP CONSTRAINT "business_file_revisions_tax_answer_check",
  DROP COLUMN "tax_effective_zone",
  DROP COLUMN "tax_effective_from_local",
  DROP COLUMN "registered_for_indirect_tax";

ALTER TABLE "sellers"."seller_files"
  DROP CONSTRAINT "seller_files_tax_answer_check",
  DROP COLUMN "tax_effective_from_local",
  DROP COLUMN "registered_for_indirect_tax";
