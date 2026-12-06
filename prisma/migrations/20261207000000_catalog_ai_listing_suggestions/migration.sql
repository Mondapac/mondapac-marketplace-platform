-- AI description writer provenance (AIS-03; catalog design 13.1 R6, data design 3.25). Creates
-- catalog.ai_listing_suggestions: one row per text the writer issued for a product, holding only
-- fingerprints (SHA-256 of the whole text and of each longer sentence), never the text. At submit
-- the server compares the frozen descriptions with these and writes the existing
-- `product_revisions.field_provenance` (typed | ai-unchanged | ai-edited). Nothing is backfilled:
-- no suggestion was ever stored before (the writer has never been switched on).
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "catalog"."ai_listing_suggestions" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "product_id" UUID NOT NULL,
    "field_id" TEXT NOT NULL,
    "suggestion_sha256" BYTEA NOT NULL,
    "sentence_sha256" BYTEA[],
    "prompt_version" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ai_listing_suggestions_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateIndex
CREATE INDEX "ai_listing_suggestions_market_id_product_id_created_at_idx" ON "catalog"."ai_listing_suggestions"("market_id", "product_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "catalog"."ai_listing_suggestions" ADD CONSTRAINT "ai_listing_suggestions_market_id_product_id_fkey" FOREIGN KEY ("market_id", "product_id") REFERENCES "catalog"."products"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Hand-written: CHECKs. The sentence list is never null (Prisma maps a list as nullable) and holds
-- at most 100 fingerprints without a null; each fingerprint is 32 bytes (the writer is the only
-- writer; a CHECK cannot look inside the array without a function). Field ids grow with the
-- writer's fields.
ALTER TABLE "catalog"."ai_listing_suggestions"
  ADD CONSTRAINT "ai_listing_suggestions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "ai_listing_suggestions_field_id_check" CHECK ("field_id" IN ('description')),
  ADD CONSTRAINT "ai_listing_suggestions_suggestion_sha256_check" CHECK (octet_length("suggestion_sha256") = 32),
  ADD CONSTRAINT "ai_listing_suggestions_sentence_sha256_check" CHECK (
    "sentence_sha256" IS NOT NULL
    AND cardinality("sentence_sha256") <= 100
    AND array_position("sentence_sha256", NULL) IS NULL),
  ADD CONSTRAINT "ai_listing_suggestions_prompt_version_check" CHECK (
    "prompt_version" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$');

-- Grants (database-designer). Insert-only for the application: a fingerprint never changes. The
-- rows go with the product (cascade); no application path deletes them today.
GRANT SELECT, INSERT ON TABLE "catalog"."ai_listing_suggestions" TO "mondapac_app";
