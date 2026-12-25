-- Reverts 20261225187000_sellers_changes_requested. The requests, their reasons and notes are lost.
-- An older API cannot read `changes-requested`, so such a revision becomes one that an admin
-- withdrew: the seller keeps the draft and can submit again.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

REVOKE SELECT, INSERT ON TABLE "sellers"."change_request_marks" FROM "mondapac_app";
REVOKE SELECT, INSERT, UPDATE ("extra_submission_window_at") ON TABLE "sellers"."change_requests" FROM "mondapac_app";

DROP INDEX "sellers"."seller_files_market_id_seller_id_changes_idx";
ALTER TABLE "sellers"."seller_files"
  DROP CONSTRAINT "seller_files_changes_revision_id_check",
  DROP CONSTRAINT "seller_files_market_id_seller_id_changes_revision_id_fkey",
  DROP COLUMN "changes_revision_id";

DROP TABLE "sellers"."change_request_marks";
DROP TABLE "sellers"."change_requests";

UPDATE "sellers"."business_file_revisions"
   SET "status" = 'withdrawn', "withdraw_cause" = 'cancelled', "withdrawn_by_kind" = 'admin',
       "withdrawn_at" = "status_changed_at"
 WHERE "status" = 'changes-requested';
ALTER TABLE "sellers"."business_file_revisions" DROP CONSTRAINT "business_file_revisions_status_check";
ALTER TABLE "sellers"."business_file_revisions"
  ADD CONSTRAINT "business_file_revisions_status_check" CHECK (
    "status" IN ('pending', 'approved', 'rejected', 'withdrawn', 'superseded')) NOT VALID;
ALTER TABLE "sellers"."business_file_revisions" VALIDATE CONSTRAINT "business_file_revisions_status_check";
