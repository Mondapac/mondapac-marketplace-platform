-- The lowest metric of a health snapshot may be 'late-accept'. The score has had this metric since
-- formula v2 (20261130, SELLER_HEALTH_METRICS in the sellers domain), but the CHECK of
-- 20261101070000 still listed the five of v1, so a store whose lowest metric it was could not be
-- saved. The order follows the domain list; sellers-health-store.db-spec.ts holds the two together.
--
-- The new list holds every old value, so no stored row can fail; it is added NOT VALID and then
-- validated (data design 9.3). No column, index or grant changes. The next nightly run, or
-- "Refresh now", saves the score again, but it recounts three days only: the counters of a day are
-- saved in the same unit as the score, so a store that failed for longer misses those days until
-- they leave the window. No deployed environment holds such rows; one that did would need a recount.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "sellers"."seller_health_snapshots"
  DROP CONSTRAINT "seller_health_snapshots_metric_check",
  ADD CONSTRAINT "seller_health_snapshots_metric_check" CHECK ("lowest_metric" IS NULL OR "lowest_metric" IN
    ('seller-cancellations', 'late-ready', 'late-accept', 'customer-rating', 'lost-disputes', 'reports')) NOT VALID;
ALTER TABLE "sellers"."seller_health_snapshots" VALIDATE CONSTRAINT "seller_health_snapshots_metric_check";
