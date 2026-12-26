-- Reverts 20261225188000_sellers_buying_gate_states. Lost: which sellers the last sweep saw closed; the
-- six-hourly rebuild of the search index repairs what a missing row would have told it.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "sellers"."buying_gate_states";
