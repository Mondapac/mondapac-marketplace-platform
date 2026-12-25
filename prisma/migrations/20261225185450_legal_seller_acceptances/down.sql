-- Reverses 20261225185450_legal_seller_acceptances. Every recorded acceptance is lost with the
-- table: export it first if any seller has accepted.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

REVOKE SELECT, INSERT ON TABLE "legal"."seller_acceptances" FROM "mondapac_app";
DROP TABLE "legal"."seller_acceptances";
DROP FUNCTION "legal"."reject_mutation"();
