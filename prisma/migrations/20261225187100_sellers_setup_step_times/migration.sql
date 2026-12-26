-- Seller sign-up PR 1.5: when each of the three setup steps that hold draft parts was first complete,
-- for the report on where sellers stop. The fourth step is the first submission, which the revision
-- already dates. The aggregate writes them; no rule reads them.
--
-- Nullable without a default, so the table is not rewritten and nothing is filled in: NULL also means
-- "completed before the times were kept". No grant: the application role has the table privileges.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "sellers"."seller_files"
  ADD COLUMN "step_business_completed_at" TIMESTAMPTZ(6),
  ADD COLUMN "step_store_completed_at" TIMESTAMPTZ(6),
  ADD COLUMN "step_address_completed_at" TIMESTAMPTZ(6);
