-- Reverses 20261225143000_certification_type_limits (docs/design/data/certification.md 9.3): the
-- grants, the triggers, the tables, then the columns. Every limit, reminder day, eligible activity
-- and extra review check is lost; the type revisions themselves stay.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

REVOKE SELECT, INSERT ON TABLE "certification"."type_review_checks" FROM "mondapac_app";
REVOKE SELECT, INSERT ON TABLE "certification"."type_eligible_activities" FROM "mondapac_app";
DROP TRIGGER "type_review_checks_revision_open" ON "certification"."type_review_checks";
DROP TRIGGER "type_review_checks_no_truncate" ON "certification"."type_review_checks";
DROP TRIGGER "type_review_checks_no_update_delete" ON "certification"."type_review_checks";
DROP TRIGGER "type_eligible_activities_revision_open" ON "certification"."type_eligible_activities";
DROP TRIGGER "type_eligible_activities_no_truncate" ON "certification"."type_eligible_activities";
DROP TRIGGER "type_eligible_activities_no_update_delete" ON "certification"."type_eligible_activities";
DROP TABLE "certification"."type_review_checks";
DROP TABLE "certification"."type_eligible_activities";
ALTER TABLE "certification"."certification_type_revisions"
  DROP CONSTRAINT "certification_type_revisions_limits_need_expiry_check",
  DROP CONSTRAINT "certification_type_revisions_reminder_days_check",
  DROP CONSTRAINT "certification_type_revisions_min_days_left_check",
  DROP CONSTRAINT "certification_type_revisions_max_validity_months_check";
ALTER TABLE "certification"."certification_type_revisions" DROP COLUMN "reminder_days";
ALTER TABLE "certification"."certification_type_revisions" DROP COLUMN "min_days_left";
ALTER TABLE "certification"."certification_type_revisions" DROP COLUMN "max_validity_months";
