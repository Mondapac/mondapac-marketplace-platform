-- Notifications on a customer's phone or computer (marketing plan PR 5.5): the browsers customers
-- turned them on in. As notifications.push_devices of the sellers: the push address and its keys
-- are sealed under the customer's own data key, only a SHA-256 of the address is readable. A table
-- of its own, because a customer has no seller and other rules decide who is sent to. New and empty.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "notifications"."customer_push_devices" (
    "market_id" VARCHAR(8) NOT NULL,
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "endpoint_hash" BYTEA NOT NULL,
    "subscription_cipher" TEXT NOT NULL,
    "device" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "renewed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "customer_push_devices_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateIndex
CREATE UNIQUE INDEX "customer_push_devices_market_id_endpoint_hash_key" ON "notifications"."customer_push_devices"("market_id", "endpoint_hash");

-- CreateIndex
CREATE INDEX "customer_push_devices_market_id_account_id_idx" ON "notifications"."customer_push_devices"("market_id", "account_id");

-- CreateIndex
CREATE INDEX "customer_push_devices_market_id_renewed_at_idx" ON "notifications"."customer_push_devices"("market_id", "renewed_at");

-- Hand-written: CHECKs. No plain push address fits: the cipher never starts with a URL scheme.
ALTER TABLE "notifications"."customer_push_devices"
  ADD CONSTRAINT "customer_push_devices_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "customer_push_devices_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "customer_push_devices_endpoint_hash_check" CHECK (octet_length("endpoint_hash") = 32),
  ADD CONSTRAINT "customer_push_devices_subscription_cipher_check" CHECK (
    char_length("subscription_cipher") BETWEEN 1 AND 8192
    AND "subscription_cipher" !~* '^\s*(https?:|\{)'
  ),
  ADD CONSTRAINT "customer_push_devices_device_check" CHECK ("device" ~ '^[a-z]{1,16}\.[a-z]{1,16}$'),
  ADD CONSTRAINT "customer_push_devices_renewed_at_check" CHECK ("renewed_at" >= "created_at");

-- Grants (least privilege). The account and the push address of a row never change: another
-- customer on the same browser is a new row.
GRANT SELECT, INSERT, DELETE, UPDATE ("session_id", "subscription_cipher", "device", "renewed_at")
  ON TABLE "notifications"."customer_push_devices" TO "mondapac_app";
