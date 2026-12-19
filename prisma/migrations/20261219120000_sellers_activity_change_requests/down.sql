-- Reverses 20261219120000_sellers_activity_change_requests. Drops the seller activity change
-- requests; open requests are lost (the seller asks again) and the decided ones lose their record.
-- What sellers carry and the change log are untouched. Run it again to start empty.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "sellers"."seller_activity_change_requests";
