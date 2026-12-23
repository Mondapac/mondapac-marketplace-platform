-- Phone notifications for new orders (Web Push, panel sound phase 2): the browsers seller-side
-- members turned them on for. The push address and its keys are stored sealed under the member's own
-- data key (platform subject keys); only a SHA-256 of the address is readable. A new, empty table.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "notifications"."push_devices" (
    "market_id" VARCHAR(8) NOT NULL,
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "endpoint_hash" BYTEA NOT NULL,
    "subscription_cipher" TEXT NOT NULL,
    "device" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "renewed_at" TIMESTAMPTZ(6) NOT NULL,
    "last_sent_at" TIMESTAMPTZ(6),
    "last_event_id" UUID,

    CONSTRAINT "push_devices_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateIndex
CREATE UNIQUE INDEX "push_devices_market_id_endpoint_hash_key" ON "notifications"."push_devices"("market_id", "endpoint_hash");

-- CreateIndex
CREATE INDEX "push_devices_market_id_seller_id_renewed_at_idx" ON "notifications"."push_devices"("market_id", "seller_id", "renewed_at");

-- CreateIndex
CREATE INDEX "push_devices_market_id_account_id_idx" ON "notifications"."push_devices"("market_id", "account_id");

-- CreateIndex
CREATE INDEX "push_devices_market_id_renewed_at_idx" ON "notifications"."push_devices"("market_id", "renewed_at");

-- Hand-written: CHECKs. No plain push address fits: the cipher never starts with a URL scheme.
ALTER TABLE "notifications"."push_devices"
  ADD CONSTRAINT "push_devices_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "push_devices_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "push_devices_endpoint_hash_check" CHECK (octet_length("endpoint_hash") = 32),
  ADD CONSTRAINT "push_devices_subscription_cipher_check" CHECK (
    char_length("subscription_cipher") BETWEEN 1 AND 8192
    AND "subscription_cipher" !~* '^\s*(https?:|\{)'
  ),
  ADD CONSTRAINT "push_devices_device_check" CHECK ("device" ~ '^[a-z]{1,16}\.[a-z]{1,16}$'),
  ADD CONSTRAINT "push_devices_renewed_at_check" CHECK ("renewed_at" >= "created_at"),
  ADD CONSTRAINT "push_devices_last_sent_check" CHECK (("last_sent_at" IS NULL) = ("last_event_id" IS NULL));

-- Grants (least privilege). The account and the push address of a row never change: another member
-- on the same browser is a new row.
GRANT SELECT, INSERT, DELETE,
  UPDATE ("seller_id", "session_id", "subscription_cipher", "device", "renewed_at", "last_sent_at", "last_event_id")
  ON TABLE "notifications"."push_devices" TO "mondapac_app";
