SET lock_timeout = '5s';

-- Reverses 20261222060300_storefront_showcase_health. The health rows are lost; the next run of
-- the job after a re-apply writes them again.
REVOKE SELECT, INSERT, DELETE ON TABLE "storefront"."showcase_health" FROM "mondapac_app";
DROP TABLE "storefront"."showcase_health";
