-- Reverses 20261223090000_sellers_order_alerts. Drops every shop's own Order alerts: the shops ring
-- as the platform set it again.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "sellers"."seller_order_alerts";
