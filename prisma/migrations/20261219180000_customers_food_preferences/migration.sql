-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "customers"."food_preferences" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "content_ciphertext" TEXT NOT NULL,
    "consent_version" VARCHAR(32) NOT NULL,
    "consent_source" VARCHAR(16) NOT NULL,
    "consented_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "food_preferences_pkey" PRIMARY KEY ("market_id","account_id")
);

-- Hand-written: scope and value checks (a new table, so the CHECKs are valid at once). The
-- profile itself is a ciphertext the database never reads; it keeps the sealed format (platform
-- subject keys, v<N>.<base64url>). The consent names the text version and where it was given.
ALTER TABLE "customers"."food_preferences"
  ADD CONSTRAINT "food_preferences_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "food_preferences_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "food_preferences_content_ciphertext_check" CHECK (
    "content_ciphertext" ~ '^v[1-9][0-9]*\.[A-Za-z0-9_-]+$'
    AND char_length("content_ciphertext") BETWEEN 41 AND 8192),
  ADD CONSTRAINT "food_preferences_consent_version_check" CHECK ("consent_version" ~ '^food-preferences-[1-9][0-9]{0,3}$'),
  ADD CONSTRAINT "food_preferences_consent_source_check" CHECK ("consent_source" IN ('account', 'assistant')),
  ADD CONSTRAINT "food_preferences_dates_check" CHECK (
    "created_at" <= "updated_at" AND "consented_at" <= "updated_at");

-- Grants. The buyer saves (insert, or a change of content and consent) and removes their own row;
-- the erasure removes it with the account. No other column ever changes.
GRANT SELECT, INSERT, UPDATE ("content_ciphertext", "consent_version", "consent_source", "consented_at", "updated_at"), DELETE ON TABLE "customers"."food_preferences" TO "mondapac_app";
