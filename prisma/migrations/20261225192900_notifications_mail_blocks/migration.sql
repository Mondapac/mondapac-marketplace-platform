-- Connections PR 9: the addresses that get no mail because it bounced or its owner complained. Only a
-- keyed one-way mark of the address is kept, never the address. Additive: the version before this one
-- does not read the table.

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "notifications"."mail_blocks" (
    "market_id" VARCHAR(8) NOT NULL,
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "key_version" SMALLINT NOT NULL,
    "address_mark" BYTEA NOT NULL,
    "reason" VARCHAR(16) NOT NULL,
    "last_event_at" TIMESTAMPTZ(6) NOT NULL,
    "released_at" TIMESTAMPTZ(6),
    "released_by_account_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "mail_blocks_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateIndex
CREATE UNIQUE INDEX "mail_blocks_market_id_address_mark_reason_key" ON "notifications"."mail_blocks"("market_id", "address_mark", "reason");

-- CreateIndex
CREATE INDEX "mail_blocks_market_id_last_event_at_idx" ON "notifications"."mail_blocks"("market_id", "last_event_at");

-- Hand-written: the shape of every column, and a release that is complete and never before the event.
ALTER TABLE "notifications"."mail_blocks"
  ADD CONSTRAINT "mail_blocks_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "mail_blocks_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "mail_blocks_key_version_check" CHECK ("key_version" BETWEEN 1 AND 3),
  ADD CONSTRAINT "mail_blocks_address_mark_check" CHECK (octet_length("address_mark") = 32),
  ADD CONSTRAINT "mail_blocks_reason_check" CHECK ("reason" IN ('bounce', 'complaint')),
  ADD CONSTRAINT "mail_blocks_released_by_account_id_check"
    CHECK (("released_at" IS NULL) = ("released_by_account_id" IS NULL)),
  ADD CONSTRAINT "mail_blocks_released_at_check" CHECK ("released_at" >= "last_event_at");

-- Hand-written: the application's rights. The mark, the reason and the key version never change.
GRANT SELECT, INSERT, DELETE, UPDATE ("last_event_at", "released_at", "released_by_account_id")
  ON TABLE "notifications"."mail_blocks" TO "mondapac_app";
