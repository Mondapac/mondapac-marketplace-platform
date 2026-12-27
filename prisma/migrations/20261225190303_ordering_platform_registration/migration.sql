-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Tax section PR 1.8 (ADR-0073 decision 6.4): whether Mondapac itself was registered for the Market's
-- indirect tax when the order was placed, and the opaque id of the period that said so. Nullable and
-- without a default, so no row is rewritten. Orders placed before, or written by a node of the release
-- before, keep neither: unknown is shown as unknown. No backfill.
ALTER TABLE "ordering"."orders"
  ADD COLUMN "platform_registered" BOOLEAN,
  ADD COLUMN "platform_registration_period_id" UUID;

-- Hand-written: both or neither. Checked for every new row now; the next migration validates it.
ALTER TABLE "ordering"."orders"
  ADD CONSTRAINT "orders_platform_registration_check" CHECK (
    ("platform_registered" IS NULL) = ("platform_registration_period_id" IS NULL)
  ) NOT VALID;

-- No foreign key: the period belongs to `tax` (ADR-0004). No index: nothing looks one up. No grant:
-- the columns are written only by the insert, which the app role already holds, and never change
-- afterwards.
