-- Post preview links (blog upgrade PR 4.5, the page preview pattern of storefront.page_previews):
-- one row per one-time link an admin makes to see one version of one post on the buyer site, in a
-- new tab. Only the SHA-256 of the token is kept. A link lasts at most 15 minutes and is spent by
-- its first read (redeemed_at). The spend also keeps the SHA-256 of a picture key that lets the
-- browser read the pictures of that version for at most an hour (images_until). Rows are never
-- deleted by the API.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "blog"."post_previews" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "post_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "admin_account_id" UUID NOT NULL,
    "admin_session_id" UUID NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "redeemed_at" TIMESTAMPTZ(6),
    "image_key_hash" BYTEA,
    "images_until" TIMESTAMPTZ(6),

    CONSTRAINT "post_previews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "post_previews_market_id_token_hash_key" ON "blog"."post_previews"("market_id", "token_hash");

-- CreateIndex: serves the foreign key to post_versions (no scan when a version row is checked) and a
-- later clean-up of a post's links.
CREATE INDEX "post_previews_market_id_post_id_version_id_idx" ON "blog"."post_previews"("market_id", "post_id", "version_id");

-- CreateIndex: an admin's links, newest first: the clean-up by age and support.
CREATE INDEX "post_previews_market_id_admin_account_id_created_at_idx" ON "blog"."post_previews"("market_id", "admin_account_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "blog"."post_previews" ADD CONSTRAINT "post_previews_market_id_post_id_fkey" FOREIGN KEY ("market_id", "post_id") REFERENCES "blog"."posts"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "blog"."post_previews" ADD CONSTRAINT "post_previews_market_id_post_id_version_id_fkey" FOREIGN KEY ("market_id", "post_id", "version_id") REFERENCES "blog"."post_versions"("market_id", "post_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: scope and value checks.
ALTER TABLE "blog"."post_previews"
  ADD CONSTRAINT "post_previews_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "post_previews_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "post_previews_token_hash_check" CHECK (octet_length("token_hash") = 32),
  -- A link expires after at most 15 minutes.
  ADD CONSTRAINT "post_previews_expires_check" CHECK ("expires_at" > "created_at" AND "expires_at" <= "created_at" + INTERVAL '15 minutes'),
  -- Spent only while it was valid.
  ADD CONSTRAINT "post_previews_redeemed_at_check" CHECK ("redeemed_at" IS NULL OR ("redeemed_at" >= "created_at" AND "redeemed_at" < "expires_at")),
  -- The picture key comes with the spend, and its pictures last at most an hour after it.
  ADD CONSTRAINT "post_previews_images_check" CHECK (
    ("redeemed_at" IS NULL AND "image_key_hash" IS NULL AND "images_until" IS NULL)
    OR ("redeemed_at" IS NOT NULL AND "image_key_hash" IS NOT NULL AND "images_until" IS NOT NULL
        AND octet_length("image_key_hash") = 32 AND "images_until" > "redeemed_at" AND "images_until" <= "redeemed_at" + INTERVAL '1 hour')
  );

-- Grants. A link is inserted, and spent once by setting its time and the picture key. Nothing else
-- changes and the API deletes nothing.
GRANT SELECT, INSERT, UPDATE ("redeemed_at", "image_key_hash", "images_until") ON TABLE "blog"."post_previews" TO "mondapac_app";
