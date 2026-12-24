-- Reverses 20261225030000_memberships_members: the grants, then the tables (their triggers go with
-- them) and the trigger functions. Levels, grants and their history are lost. The sellers' plans keep
-- working: `seller_plans` was written all along and is what the entitlement answer reads.
SET lock_timeout = '5s';

REVOKE ALL ON TABLE "memberships"."member_changes" FROM "mondapac_app";
REVOKE ALL ON TABLE "memberships"."members" FROM "mondapac_app";
REVOKE ALL ON TABLE "memberships"."member_sources" FROM "mondapac_app";

DROP TABLE "memberships"."member_changes";
DROP TABLE "memberships"."members";
DROP TABLE "memberships"."member_sources";
DROP FUNCTION "memberships"."member_changes_guard"();
DROP FUNCTION "memberships"."member_sources_guard"();
