-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Tax section PR 0.4 (ADR-0073 decision 2): whether the seller was registered for the Market's
-- indirect tax when the order was placed, and the opaque id of the period that said so. Nullable and
-- without a default, so no row is rewritten. Seller orders placed before, or written by a node of the
-- release before, keep neither: unknown is shown as unknown. No backfill.
ALTER TABLE "ordering"."seller_orders"
  ADD COLUMN "seller_registered" BOOLEAN,
  ADD COLUMN "registration_period_id" UUID;

-- Hand-written: both or neither. Checked for every new row now; the next migration validates it.
ALTER TABLE "ordering"."seller_orders"
  ADD CONSTRAINT "seller_orders_registration_check" CHECK (
    ("seller_registered" IS NULL) = ("registration_period_id" IS NULL)
  ) NOT VALID;

-- No foreign key: the period belongs to `sellers` (ADR-0004). No index: nothing looks one up. No
-- grant: the columns are written only by the insert, which the app role already holds, and never
-- change afterwards.
