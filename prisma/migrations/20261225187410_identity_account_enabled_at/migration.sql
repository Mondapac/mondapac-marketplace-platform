-- Tax settings (ADR-0073 decision 10.2; tax section PR 1.1).
--   identity.accounts.enabled_at: when a disabled account was last enabled again. An admin counts as
--   one of two only 72 hours after it. A nullable column without a default: no rewrite, no backfill.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "identity"."accounts" ADD COLUMN "enabled_at" TIMESTAMPTZ(6);
