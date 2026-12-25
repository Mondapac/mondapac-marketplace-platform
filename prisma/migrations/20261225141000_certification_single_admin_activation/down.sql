-- Reverses 20261225141000_certification_single_admin_activation. The old rule says that a decider is
-- never the proposer, and a decided proposal cannot be changed (trigger), so a `single-admin`
-- proposal cannot be kept as it is: those rows are DELETED, with their encrypted reasons. The types
-- they activated stay active, and the audit log keeps who approved what, when, with which code, and
-- that it was a single-admin decision. The Market's rule goes too: every Market needs a second admin
-- again, also after a later re-apply.
SET lock_timeout = '5s';

LOCK TABLE "certification"."relaxation_proposals" IN ACCESS EXCLUSIVE MODE;
DELETE FROM "certification"."relaxation_proposals" WHERE "decision_mode" = 'single-admin';

ALTER TABLE "certification"."relaxation_proposals"
  DROP CONSTRAINT "relaxation_proposals_decision_reason_ciphertext_check",
  DROP CONSTRAINT "relaxation_proposals_decision_reason_check",
  DROP CONSTRAINT "relaxation_proposals_single_admin_check",
  DROP CONSTRAINT "relaxation_proposals_decision_mode_check",
  DROP CONSTRAINT "relaxation_proposals_second_admin_check",
  ADD CONSTRAINT "relaxation_proposals_second_admin_check" CHECK (
    "decided_by_account_id" IS NULL OR "decided_by_account_id" <> "proposer_account_id");

DROP TABLE "certification"."type_approval_rules";

ALTER TABLE "certification"."relaxation_proposals"
  DROP COLUMN "decision_reason_ciphertext",
  DROP COLUMN "decision_mode";
