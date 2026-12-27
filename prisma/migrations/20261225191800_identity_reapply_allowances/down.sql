-- Reverts 20261225191800_identity_reapply_allowances. A seller that was allowed one more application
-- and has not used it is back at the Market's limit; the reasons are gone.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "identity"."reapply_allowances";
ALTER TABLE "identity"."seller_access" DROP CONSTRAINT "seller_access_extra_reapply_check";
ALTER TABLE "identity"."seller_access" DROP COLUMN "extra_reapply";
