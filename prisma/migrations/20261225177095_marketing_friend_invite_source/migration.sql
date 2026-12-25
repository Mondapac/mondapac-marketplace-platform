-- A friend's invite as the source of an order (marketing plan PR 4.5, part 1;
-- docs/modules/marketing/notes.md): whether another buyer's invite brought the buyer, yes or no,
-- never who. The rows so far say no: links were counted in no Market yet, and a typed code wins over
-- an invite anyway. A constant default rewrites nothing; the table is small.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "marketing"."order_sources" ADD COLUMN "friend_invite" BOOLEAN NOT NULL DEFAULT false;

-- Hand-written: an order may now come from an invite alone.
ALTER TABLE "marketing"."order_sources"
  DROP CONSTRAINT "order_sources_some_source_check",
  ADD CONSTRAINT "order_sources_some_source_check" CHECK ("partner_id" IS NOT NULL OR "link_id" IS NOT NULL OR "friend_invite");

-- CreateIndex
CREATE INDEX "order_sources_market_id_recorded_at_idx" ON "marketing"."order_sources"("market_id", "recorded_at");
