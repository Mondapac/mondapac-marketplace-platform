-- Reverses 20261130030000_inventory_rate_counters_origin_kind: the per-origin counters go first,
-- so the narrower CHECK holds again.
SET lock_timeout = '5s';
DELETE FROM "inventory"."rate_counters" WHERE "kind" = 'reserve.origin.15min';
ALTER TABLE "inventory"."rate_counters"
  DROP CONSTRAINT "rate_counters_kind_check",
  ADD CONSTRAINT "rate_counters_kind_check"
    CHECK ("kind" IN ('reserve.account.15min', 'reserve.account.day'));
