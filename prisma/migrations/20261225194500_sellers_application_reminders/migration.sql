-- The reminders of applications that were started and not submitted (seller sign-up journey PR 4.1; sellers
-- data design 3.17). A new, empty table: how many went out for a seller, when, and whether the seller
-- wants no more. No other table is read or changed; the foreign key locks seller_files for a moment.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "sellers"."application_reminders" (
    "seller_id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "sent_count" SMALLINT NOT NULL,
    "last_sent_at" TIMESTAMPTZ(6) NOT NULL,
    "stopped_at" TIMESTAMPTZ(6),

    CONSTRAINT "application_reminders_pkey" PRIMARY KEY ("seller_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "application_reminders_market_id_seller_id_key" ON "sellers"."application_reminders"("market_id", "seller_id");

-- AddForeignKey
ALTER TABLE "sellers"."application_reminders" ADD CONSTRAINT "application_reminders_market_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_id") REFERENCES "sellers"."seller_files"("market_id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written from here.
ALTER TABLE "sellers"."application_reminders"
  ADD CONSTRAINT "application_reminders_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "application_reminders_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  -- What the mail promises: at most three.
  ADD CONSTRAINT "application_reminders_sent_count_check" CHECK ("sent_count" BETWEEN 1 AND 3);

GRANT SELECT, INSERT, DELETE ON TABLE "sellers"."application_reminders" TO "mondapac_app";
GRANT UPDATE ("sent_count", "last_sent_at", "stopped_at")
  ON TABLE "sellers"."application_reminders" TO "mondapac_app";

-- Only the purge deletes a row: a delete would start the count again and forget that the seller said stop.
CREATE TRIGGER "application_reminders_delete_only_when_purged" BEFORE DELETE ON "sellers"."application_reminders"
  FOR EACH ROW EXECUTE FUNCTION "sellers"."delete_only_when_purged"();

COMMIT;
