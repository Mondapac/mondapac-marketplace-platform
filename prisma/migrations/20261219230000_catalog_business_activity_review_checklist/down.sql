-- Reverts 20261219230000_catalog_business_activity_review_checklist.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

REVOKE UPDATE ("review_checklist") ON TABLE "catalog"."business_activities" FROM "mondapac_app";
ALTER TABLE "catalog"."business_activity_revisions" DROP COLUMN IF EXISTS "review_checklist";
ALTER TABLE "catalog"."business_activities" DROP COLUMN IF EXISTS "review_checklist";
