-- Reverses 20261225105000_promotions_wallet_outbox: drops the two outboxes. Events not yet relayed
-- are lost; the credits themselves stay, and are read again through the reporting facades.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

REVOKE SELECT, INSERT, UPDATE ("published_at") ON TABLE "wallet"."outbox" FROM "mondapac_app";
DROP TABLE "wallet"."outbox";
REVOKE SELECT, INSERT, UPDATE ("published_at") ON TABLE "promotions"."outbox" FROM "mondapac_app";
DROP TABLE "promotions"."outbox";
