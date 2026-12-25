-- The erasure of a seller that was never approved (sellers design R-9; seller sign-up journey 0.6a).
-- The row stays, as ids and codes, because `access_decisions` is append-only and points at it; the
-- mark hides the seller from every read. NULL for every row of today: no backfill. The application
-- role already updates this table (identity data design section 7): no grant changes.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "identity"."seller_access" ADD COLUMN "erased_at" TIMESTAMPTZ(6);

-- Hand-written: only a registered seller that waits for a decision or was refused is ever erased.
ALTER TABLE "identity"."seller_access"
  ADD CONSTRAINT "seller_access_erased_check" CHECK (
    "erased_at" IS NULL OR ("registered_at" IS NOT NULL AND "state" IN ('pending', 'rejected')));
