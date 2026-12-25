-- Reverses 20261225180000_loyalty_points_ledger: the grants first, then the tables (children first)
-- and the trigger functions. Every point of every buyer is lost with it: never after points were
-- given. The empty schema "loyalty" stays, without its USAGE grant, as the leftover check of
-- docs/design/data/platform.md 10.5 expects.
SET lock_timeout = '5s';

REVOKE ALL ON TABLE "loyalty"."point_entries" FROM "mondapac_app";
REVOKE ALL ON TABLE "loyalty"."order_points" FROM "mondapac_app";
REVOKE ALL ON TABLE "loyalty"."order_decisions" FROM "mondapac_app";
REVOKE ALL ON TABLE "loyalty"."accounts" FROM "mondapac_app";
REVOKE ALL ON TABLE "loyalty"."program_versions" FROM "mondapac_app";
REVOKE USAGE ON SCHEMA "loyalty" FROM "mondapac_app";

DROP TABLE "loyalty"."point_entries";
DROP TABLE "loyalty"."order_points";
DROP TABLE "loyalty"."order_decisions";
DROP TABLE "loyalty"."accounts";
DROP TABLE "loyalty"."program_versions";
DROP FUNCTION "loyalty"."check_order_points"();
DROP FUNCTION "loyalty"."check_account_balance"();
DROP FUNCTION "loyalty"."check_entry_chain"();
DROP FUNCTION "loyalty"."guard_order_points_update"();
DROP FUNCTION "loyalty"."guard_entry_insert"();
DROP FUNCTION "loyalty"."guard_account_update"();
DROP FUNCTION "loyalty"."reject_mutation"();
