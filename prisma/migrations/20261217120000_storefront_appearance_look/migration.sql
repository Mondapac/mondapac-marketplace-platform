-- Storefront settings, Appearance tab: the look of the buyer site (palettes, shape, fonts).
--  1. `appearance_settings`: insert-only versions of the look of a Market. The four built-in
--     palettes live in code (apps/api/src/modules/storefront/domain/appearance-look.ts); the
--     admin's own palettes (P1-P8, at most 8) are a JSON array in the row.
--  2. The customer's kept palette (`accounts.storefront_palette`) may now also be one of P1-P8.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "storefront"."appearance_settings" (
    "market_id" VARCHAR(8) NOT NULL,
    "version" INTEGER NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "default_palette" VARCHAR(4) NOT NULL,
    "buyer_choice" BOOLEAN NOT NULL,
    "buyer_palettes" TEXT[] NOT NULL,
    "custom_palettes" JSONB NOT NULL,
    "corners" VARCHAR(8) NOT NULL,
    "text_size" VARCHAR(8) NOT NULL,
    "font_en_heading" VARCHAR(32) NOT NULL,
    "font_en_body" VARCHAR(32) NOT NULL,
    "font_fa" VARCHAR(32) NOT NULL,
    "font_ar" VARCHAR(32) NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by" UUID NOT NULL,

    CONSTRAINT "appearance_settings_pkey" PRIMARY KEY ("market_id","version")
);

-- Hand-written checks: closed lists and bounds (the use case validates the colours and the gate).
ALTER TABLE "storefront"."appearance_settings"
  ADD CONSTRAINT "appearance_settings_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "appearance_settings_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "appearance_settings_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "appearance_settings_default_palette_check" CHECK ("default_palette" ~ '^([A-D]|P[1-8])$'),
  ADD CONSTRAINT "appearance_settings_buyer_palettes_check" CHECK (
    cardinality("buyer_palettes") <= 12
    AND "buyer_palettes" <@ ARRAY['A','B','C','D','P1','P2','P3','P4','P5','P6','P7','P8']::text[]),
  ADD CONSTRAINT "appearance_settings_custom_palettes_check" CHECK (
    jsonb_typeof("custom_palettes") = 'array' AND jsonb_array_length("custom_palettes") <= 8),
  ADD CONSTRAINT "appearance_settings_corners_check" CHECK ("corners" IN ('sharp', 'soft', 'round')),
  ADD CONSTRAINT "appearance_settings_text_size_check" CHECK ("text_size" IN ('standard', 'larger')),
  ADD CONSTRAINT "appearance_settings_fonts_check" CHECK (
    "font_en_heading" ~ '^[a-z][a-z0-9-]{0,31}$' AND "font_en_body" ~ '^[a-z][a-z0-9-]{0,31}$'
    AND "font_fa" ~ '^[a-z][a-z0-9-]{0,31}$' AND "font_ar" ~ '^[a-z][a-z0-9-]{0,31}$');

-- Grants: inserted and read, never updated or deleted by the application.
GRANT SELECT, INSERT ON TABLE "storefront"."appearance_settings" TO "mondapac_app";

-- A customer may keep one of the admin's own palettes (P1-P8) as well as A-D. The accounts table is
-- hot (every sign-in reads it), so the new CHECK is added NOT VALID (no table scan under the lock)
-- and validated afterwards, which only takes SHARE UPDATE EXCLUSIVE. This storefront migration
-- changes an identity-owned constraint on purpose: the column exists for this feature (buyer account
-- Settings), and its list of palettes now grows with the storefront's.
ALTER TABLE "identity"."accounts" DROP CONSTRAINT "accounts_storefront_palette_check";
ALTER TABLE "identity"."accounts"
  ADD CONSTRAINT "accounts_storefront_palette_check"
    CHECK ("storefront_palette" IS NULL OR "storefront_palette" ~ '^([A-D]|P[1-8])$') NOT VALID;
ALTER TABLE "identity"."accounts" VALIDATE CONSTRAINT "accounts_storefront_palette_check";
