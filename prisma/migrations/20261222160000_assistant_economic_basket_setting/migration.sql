-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- "Economic basket" (buyer assistant stage 2): off until an admin switches it on. Rows written
-- before this column existed read as off. Insert-only table: no grant changes.
ALTER TABLE "assistant"."settings" ADD COLUMN "economic_basket" BOOLEAN NOT NULL DEFAULT false;
