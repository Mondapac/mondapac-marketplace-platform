-- Reverses 20261225020200_memberships_plan_builder: the grants, then the tables (children first,
-- their triggers go with them) and the trigger functions. Every program, plan, version, draft and
-- offer is lost. The three seller plans keep working: `plan_entitlements`, `seller_plans` and
-- `overrides` were written all along, and the release before this one reads only them.
SET lock_timeout = '5s';

REVOKE ALL ON TABLE "memberships"."plan_offers" FROM "mondapac_app";
REVOKE ALL ON TABLE "memberships"."plan_versions" FROM "mondapac_app";
REVOKE ALL ON TABLE "memberships"."plans" FROM "mondapac_app";
REVOKE ALL ON TABLE "memberships"."programs" FROM "mondapac_app";

DROP TABLE "memberships"."plan_offers";
DROP TABLE "memberships"."plan_versions";
DROP TABLE "memberships"."plans";
DROP TABLE "memberships"."programs";
DROP FUNCTION "memberships"."plan_offers_guard"();
DROP FUNCTION "memberships"."plan_versions_guard"();
