-- Reverts 20261220010000_service_area_fleets. A history row of kind `fleets` blocks the old
-- check: the down migration then fails, as it should (history is never deleted).
SET lock_timeout = '5s';

ALTER TABLE "platform"."service_area_history"
  DROP CONSTRAINT "service_area_history_change_check",
  ADD CONSTRAINT "service_area_history_change_check" CHECK (
    "change" IN ('seeded', 'created', 'switched', 'postcodes', 'names', 'region', 'archived'));

DROP TABLE "platform"."service_area_fleet_seeds";
DROP TABLE "platform"."service_area_fleets";
