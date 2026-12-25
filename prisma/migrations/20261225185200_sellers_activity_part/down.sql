-- Reverts 20261225185200_sellers_activity_part: a draft that lacks only the choice of activities reads
-- complete again, as the version before judges it. Whether a Market needs the business identifier is
-- configuration, not data, so a draft without one stays incomplete until its next save corrects it.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

UPDATE "sellers"."seller_files" f
   SET "draft_complete" = true
 WHERE NOT f."draft_complete"
   AND f."approved_revision_id" IS NULL
   AND f."store_name" IS NOT NULL
   AND f."business_name_ciphertext" IS NOT NULL
   AND f."phone_ciphertext" IS NOT NULL
   AND f."address_ciphertext" IS NOT NULL
   AND f."operating_timezone" IS NOT NULL
   AND f."identifier_index" IS NOT NULL
   AND f."draft_slug" IS NOT NULL
   AND NOT EXISTS (
         SELECT 1 FROM "sellers"."seller_activity_requests" r
          WHERE r."market_id" = f."market_id" AND r."seller_id" = f."seller_id"
       );
