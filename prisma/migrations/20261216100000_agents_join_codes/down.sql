-- Reverses 20261216100000_agents_join_codes: the grants first, then the table and the trigger
-- function. Every join code is lost with it (no agent can join with a code issued before). The
-- empty schema "agents" stays, without its USAGE grant, as the leftover check of
-- docs/design/data/platform.md 10.5 expects.
SET lock_timeout = '5s';

REVOKE ALL ON TABLE "agents"."join_codes" FROM "mondapac_app";
REVOKE USAGE ON SCHEMA "agents" FROM "mondapac_app";

DROP TABLE "agents"."join_codes";
DROP FUNCTION "agents"."join_codes_guard"();
