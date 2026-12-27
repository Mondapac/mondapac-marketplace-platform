-- Reverts 20261225189600_certification_purge_abandoned_applicants. Lost: which sellers were purged here.
-- What was purged does not come back. DROP TRIGGER, DROP INDEX and DROP TABLE take ACCESS EXCLUSIVE.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

REVOKE DELETE ON TABLE
  "certification"."issuer_requests",
  "certification"."seller_certification_submissions",
  "certification"."seller_submission_documents",
  "certification"."issuer_request_documents",
  "certification"."seller_submission_decisions",
  "certification"."seller_submission_answers",
  "certification"."submission_review_checks",
  "certification"."submission_scope_readings",
  "certification"."seller_issuer_confirmations",
  "certification"."seller_certification_history"
  FROM "mondapac_app";

DROP TRIGGER "issuer_requests_delete_only_when_purged" ON "certification"."issuer_requests";
CREATE OR REPLACE TRIGGER "seller_certification_submissions_no_update_delete" BEFORE UPDATE OR DELETE ON "certification"."seller_certification_submissions"
  FOR EACH ROW EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE OR REPLACE TRIGGER "seller_submission_documents_no_update_delete" BEFORE UPDATE OR DELETE ON "certification"."seller_submission_documents"
  FOR EACH ROW EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE OR REPLACE TRIGGER "issuer_request_documents_no_update_delete" BEFORE UPDATE OR DELETE ON "certification"."issuer_request_documents"
  FOR EACH ROW EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE OR REPLACE TRIGGER "seller_submission_decisions_no_update_delete" BEFORE UPDATE OR DELETE ON "certification"."seller_submission_decisions"
  FOR EACH ROW EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE OR REPLACE TRIGGER "seller_submission_answers_no_update_delete" BEFORE UPDATE OR DELETE ON "certification"."seller_submission_answers"
  FOR EACH ROW EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE OR REPLACE TRIGGER "submission_review_checks_no_update_delete" BEFORE UPDATE OR DELETE ON "certification"."submission_review_checks"
  FOR EACH ROW EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE OR REPLACE TRIGGER "submission_scope_readings_no_update_delete" BEFORE UPDATE OR DELETE ON "certification"."submission_scope_readings"
  FOR EACH ROW EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE OR REPLACE TRIGGER "seller_issuer_confirmations_no_update_delete" BEFORE UPDATE OR DELETE ON "certification"."seller_issuer_confirmations"
  FOR EACH ROW EXECUTE FUNCTION "certification"."reject_mutation"();
CREATE OR REPLACE TRIGGER "seller_certification_history_no_update_delete" BEFORE UPDATE OR DELETE ON "certification"."seller_certification_history"
  FOR EACH ROW EXECUTE FUNCTION "certification"."reject_mutation"();
DROP FUNCTION "certification"."certificate_row_guard"();
DROP FUNCTION "certification"."submission_row_guard"();
DROP FUNCTION "certification"."seller_row_guard"();
DROP TRIGGER "issuer_requests_never_after_purge" ON "certification"."issuer_requests";
DROP TRIGGER "seller_certifications_never_after_purge" ON "certification"."seller_certifications";
DROP FUNCTION "certification"."never_after_purge"();
DROP INDEX "certification"."issuer_requests_market_id_seller_id_idx";
DROP TABLE "certification"."purged_sellers";
DROP FUNCTION "certification"."purged_sellers_guard"();
