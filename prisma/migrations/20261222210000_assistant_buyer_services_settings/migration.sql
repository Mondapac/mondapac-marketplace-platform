-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Buyer services (buyer assistant stage 4): "Check delivery area", "Rating summaries" and
-- "Current offers", each off until an admin switches it on. Rows written before these columns
-- existed read as off. Insert-only table: no grant changes.
ALTER TABLE "assistant"."settings"
  ADD COLUMN "delivery_area_check" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "review_summaries" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "offers_list" BOOLEAN NOT NULL DEFAULT false;
