-- A shop's own Order alerts (panel sound phase 1): the sound, the volume and whether the panel rings
-- until an order is answered, for every device of the shop. NULL is "as the platform set it"; a shop
-- that never saved the page has no row. Nothing is backfilled.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "sellers"."seller_order_alerts" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "tone" TEXT,
    "volume" TEXT,
    "repeat_until_answered" BOOLEAN,
    "version" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by_account_id" UUID NOT NULL,

    CONSTRAINT "seller_order_alerts_pkey" PRIMARY KEY ("market_id","seller_id")
);

-- AddForeignKey
ALTER TABLE "sellers"."seller_order_alerts" ADD CONSTRAINT "seller_order_alerts_market_id_seller_id_fkey" FOREIGN KEY ("market_id", "seller_id") REFERENCES "sellers"."seller_files"("market_id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: CHECKs.
ALTER TABLE "sellers"."seller_order_alerts"
  ADD CONSTRAINT "seller_order_alerts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_order_alerts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_order_alerts_tone_check" CHECK ("tone" IN ('rising', 'bell', 'phone')),
  ADD CONSTRAINT "seller_order_alerts_volume_check" CHECK ("volume" IN ('normal', 'loud', 'maximum')),
  ADD CONSTRAINT "seller_order_alerts_version_check" CHECK ("version" >= 1);

-- Grants (least privilege). A row is never deleted; a save updates only the choices.
GRANT SELECT, INSERT,
  UPDATE ("tone", "volume", "repeat_until_answered", "version", "updated_at", "updated_by_account_id")
  ON TABLE "sellers"."seller_order_alerts" TO "mondapac_app";
