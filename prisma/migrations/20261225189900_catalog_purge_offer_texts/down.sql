-- Reverts 20261225189900_catalog_purge_offer_texts. Lost: which sellers were purged here. What was purged
-- does not come back. DROP TRIGGER and DROP TABLE take ACCESS EXCLUSIVE: run it at a quiet time.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- offers before offer_history, the order in which the application writes them.
DROP TRIGGER "offers_never_after_purge" ON "catalog"."offers";
REVOKE DELETE ON TABLE "catalog"."offer_history" FROM "mondapac_app";
CREATE OR REPLACE TRIGGER "offer_history_no_update_delete" BEFORE UPDATE OR DELETE ON "catalog"."offer_history"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."reject_mutation"();
DROP FUNCTION "catalog"."offer_history_guard"();
DROP FUNCTION "catalog"."offers_never_after_purge"();
DROP TABLE "catalog"."purged_sellers";
DROP FUNCTION "catalog"."purged_sellers_guard"();
