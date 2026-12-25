-- Reverts 20261225185400_identity_seller_access_erased. An erased seller must not come back as a
-- waiting application in code that does not know the mark, so it is left as one that was never
-- registered, which that code hides too. Its accounts and keys are gone either way.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "identity"."seller_access" DROP CONSTRAINT "seller_access_erased_check";
UPDATE "identity"."seller_access" SET "registered_at" = NULL WHERE "erased_at" IS NOT NULL;
ALTER TABLE "identity"."seller_access" DROP COLUMN "erased_at";
