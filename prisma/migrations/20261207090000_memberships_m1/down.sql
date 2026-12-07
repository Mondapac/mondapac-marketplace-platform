-- Reverses 20261207090000_memberships_m1: the grants first, then the tables and the trigger
-- function. Every plan entitlement, seller plan and override is lost with it (every seller is back
-- on the default plan with no entitlement: the seller assistant is off for all). The empty schema
-- "memberships" stays, without its USAGE grant, as the leftover check of
-- docs/design/data/platform.md 10.5 expects.
SET lock_timeout = '5s';

REVOKE ALL ON TABLE "memberships"."overrides" FROM "mondapac_app";
REVOKE ALL ON TABLE "memberships"."seller_plans" FROM "mondapac_app";
REVOKE ALL ON TABLE "memberships"."plan_entitlements" FROM "mondapac_app";
REVOKE USAGE ON SCHEMA "memberships" FROM "mondapac_app";

DROP TABLE "memberships"."overrides";
DROP TABLE "memberships"."seller_plans";
DROP TABLE "memberships"."plan_entitlements";
DROP FUNCTION "memberships"."overrides_guard"();
