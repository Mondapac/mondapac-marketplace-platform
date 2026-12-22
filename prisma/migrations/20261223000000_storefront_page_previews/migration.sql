-- Page preview links (page editor design v5 section 6, build PR 1.1): one row per one-time link an
-- admin makes to see one version of one page on the buyer site, inside the admin's Preview window.
-- Only the SHA-256 of the token is kept. A link lasts at most 15 minutes and is spent by its first
-- read (redeemed_at). Rows are never deleted by the API.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "storefront"."page_previews" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "page_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "admin_account_id" UUID NOT NULL,
    "admin_session_id" UUID NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "redeemed_at" TIMESTAMPTZ(6),

    CONSTRAINT "page_previews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "page_previews_market_id_token_hash_key" ON "storefront"."page_previews"("market_id", "token_hash");

-- CreateIndex: serves the foreign key to page_versions (a version or page removed later checks
-- this table without a scan) and the clean-up of a page's links (FE-20261222-page-preview-cleanup).
CREATE INDEX "page_previews_market_id_page_id_version_id_idx" ON "storefront"."page_previews"("market_id", "page_id", "version_id");

-- CreateIndex: an admin's links, newest first: the clean-up by age and an admin's recent links
-- (support, a per-admin cap if one is ever needed).
CREATE INDEX "page_previews_market_id_admin_account_id_created_at_idx" ON "storefront"."page_previews"("market_id", "admin_account_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "storefront"."page_previews" ADD CONSTRAINT "page_previews_market_id_page_id_fkey" FOREIGN KEY ("market_id", "page_id") REFERENCES "storefront"."pages"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "storefront"."page_previews" ADD CONSTRAINT "page_previews_market_id_page_id_version_id_fkey" FOREIGN KEY ("market_id", "page_id", "version_id") REFERENCES "storefront"."page_versions"("market_id", "page_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: scope and value checks.
ALTER TABLE "storefront"."page_previews"
  ADD CONSTRAINT "page_previews_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "page_previews_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "page_previews_token_hash_check" CHECK (octet_length("token_hash") = 32),
  -- A link expires after at most 15 minutes.
  ADD CONSTRAINT "page_previews_expires_check" CHECK ("expires_at" > "created_at" AND "expires_at" <= "created_at" + INTERVAL '15 minutes'),
  -- Spent only while it was valid.
  ADD CONSTRAINT "page_previews_redeemed_at_check" CHECK ("redeemed_at" IS NULL OR ("redeemed_at" >= "created_at" AND "redeemed_at" < "expires_at"));

-- Grants. A link is inserted, and spent once by setting its time. Nothing else changes and the API
-- deletes nothing.
GRANT SELECT, INSERT, UPDATE ("redeemed_at") ON TABLE "storefront"."page_previews" TO "mondapac_app";
