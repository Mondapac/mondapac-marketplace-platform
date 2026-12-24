-- Popup preview links (popup upgrade design v3 section 5.3, build PR 2.3): one row per one-time
-- link an admin makes to see one popup on the buyer site, inside the admin's Preview window. A link
-- shows a saved version (popup_id and version_id) or an unsaved form (format and content: only what
-- is drawn, no version is made). Only the SHA-256 of the token is kept. A link lasts at most 10
-- minutes and is spent by its first read (redeemed_at), which also clears the unsaved content. A
-- job deletes the expired rows.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "storefront"."popup_previews" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "popup_id" UUID,
    "version_id" UUID,
    "format" TEXT,
    "content" JSONB,
    "admin_account_id" UUID NOT NULL,
    "admin_session_id" UUID NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "redeemed_at" TIMESTAMPTZ(6),

    CONSTRAINT "popup_previews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "popup_previews_market_id_token_hash_key" ON "storefront"."popup_previews"("market_id", "token_hash");

-- CreateIndex: serves the foreign key to popup_versions.
CREATE INDEX "popup_previews_market_id_popup_id_version_id_idx" ON "storefront"."popup_previews"("market_id", "popup_id", "version_id");

-- CreateIndex: the hourly clean-up of expired links.
CREATE INDEX "popup_previews_market_id_expires_at_idx" ON "storefront"."popup_previews"("market_id", "expires_at");

-- AddForeignKey
ALTER TABLE "storefront"."popup_previews" ADD CONSTRAINT "popup_previews_market_id_popup_id_version_id_fkey" FOREIGN KEY ("market_id", "popup_id", "version_id") REFERENCES "storefront"."popup_versions"("market_id", "popup_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: scope and value checks.
ALTER TABLE "storefront"."popup_previews"
  ADD CONSTRAINT "popup_previews_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "popup_previews_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "popup_previews_token_hash_check" CHECK (octet_length("token_hash") = 32),
  -- A saved version, or an unsaved form whose content goes when the link is spent; never both.
  ADD CONSTRAINT "popup_previews_source_check" CHECK (
    ("popup_id" IS NOT NULL AND "version_id" IS NOT NULL AND "format" IS NULL AND "content" IS NULL)
    OR ("popup_id" IS NULL AND "version_id" IS NULL AND "format" IS NOT NULL
        AND ("content" IS NULL) = ("redeemed_at" IS NOT NULL))
  ),
  ADD CONSTRAINT "popup_previews_format_check" CHECK ("format" IS NULL OR "format" IN ('modal', 'top-bar')),
  ADD CONSTRAINT "popup_previews_content_check" CHECK ("content" IS NULL OR (jsonb_typeof("content") = 'object' AND octet_length("content"::text) <= 8192)),
  -- A link expires after at most 10 minutes.
  ADD CONSTRAINT "popup_previews_expires_check" CHECK ("expires_at" > "created_at" AND "expires_at" <= "created_at" + INTERVAL '10 minutes'),
  -- Spent only while it was valid.
  ADD CONSTRAINT "popup_previews_redeemed_at_check" CHECK ("redeemed_at" IS NULL OR ("redeemed_at" >= "created_at" AND "redeemed_at" < "expires_at"));

-- Grants. A link is inserted, spent once (its time set and its content cleared) and deleted by the
-- clean-up job once expired. Nothing else changes.
GRANT SELECT, INSERT, DELETE, UPDATE ("redeemed_at", "content") ON TABLE "storefront"."popup_previews" TO "mondapac_app";
