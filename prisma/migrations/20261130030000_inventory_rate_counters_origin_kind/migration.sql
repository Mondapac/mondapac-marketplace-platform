-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The per-origin reserve limit (inventory design 5.4, Hassan Q-S2; gap 3 of the anti-hoarding
-- review, 29 Nov 2026): 30 holds per 15 minutes per (Market, origin), the origin being the IPv4
-- address or the IPv6 /64, stored only as its HMAC. The kind CHECK lists the new kind.
ALTER TABLE "inventory"."rate_counters"
  DROP CONSTRAINT "rate_counters_kind_check",
  ADD CONSTRAINT "rate_counters_kind_check"
    CHECK ("kind" IN ('reserve.account.15min', 'reserve.account.day', 'reserve.origin.15min'));
