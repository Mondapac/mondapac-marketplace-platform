-- Reverses 20261216130000_agents_join: the outbox and the agents table go (every agent profile and
-- every event not yet relayed is lost; the identity accounts of the agents stay), then the two
-- checks of the join codes.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

REVOKE SELECT, INSERT, UPDATE ("published_at") ON TABLE "agents"."outbox" FROM "mondapac_app";
DROP TABLE "agents"."outbox";

REVOKE ALL ON TABLE "agents"."agents" FROM "mondapac_app";
DROP TABLE "agents"."agents";

DROP INDEX "agents"."join_codes_market_id_reserved_account_id_open_key";

ALTER TABLE "agents"."join_codes"
  DROP CONSTRAINT "join_codes_dead_closed_check",
  DROP CONSTRAINT "join_codes_redeemed_reserved_check";
