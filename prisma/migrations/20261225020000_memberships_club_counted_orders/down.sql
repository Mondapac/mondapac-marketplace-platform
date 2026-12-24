-- Reverses 20261225020000_memberships_club_counted_orders: the grants first, then the tables. The
-- counted orders are lost, but the worker fills the last days again from the orders after the next
-- up (memberships.reconcile-club-orders).
SET lock_timeout = '5s';

REVOKE ALL ON TABLE "memberships"."club_counting_sweeps" FROM "mondapac_app";
REVOKE ALL ON TABLE "memberships"."club_counted_orders" FROM "mondapac_app";

DROP TABLE "memberships"."club_counting_sweeps";
DROP TABLE "memberships"."club_counted_orders";
