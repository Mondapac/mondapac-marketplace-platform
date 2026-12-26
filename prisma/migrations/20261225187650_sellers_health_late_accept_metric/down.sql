-- Reverts 20261225187650_sellers_health_late_accept_metric: the CHECK as 20261101070000 wrote it. A
-- snapshot whose lowest metric is 'late-accept' would break it, so the ALTER fails (23514) and
-- changes nothing while one exists; such rows are a day's score and are never deleted from here.
-- Then a rollback takes back the application only: the wider CHECK also suits the older one.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "sellers"."seller_health_snapshots"
  DROP CONSTRAINT "seller_health_snapshots_metric_check",
  ADD CONSTRAINT "seller_health_snapshots_metric_check" CHECK ("lowest_metric" IS NULL OR "lowest_metric" IN
    ('seller-cancellations', 'late-ready', 'customer-rating', 'lost-disputes', 'reports'));
