-- Reviews v2 phase 3: quick tags. A review carries up to eight ready-made tag codes (never free
-- text; the list is code-owned and checked by the application against the Market's offered tags).
-- The published tags of a product are counted by the summary rebuild into `tag_counts`, so the
-- product page reads one small row per tag instead of counting the reviews.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- A constant default and no rewrite: the column is added in place.
ALTER TABLE "reviews"."product_reviews"
  ADD COLUMN "tags" TEXT[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT "product_reviews_tags_check" CHECK (
    cardinality("tags") <= 8
    AND array_position("tags", NULL) IS NULL
    AND array_to_string("tags", ',') ~ '^([a-z][a-z0-9-]{1,39}(,[a-z][a-z0-9-]{1,39})*)?$'
  );

GRANT UPDATE ("tags") ON TABLE "reviews"."product_reviews" TO "mondapac_app";

CREATE TABLE "reviews"."tag_counts" (
  "market_id" VARCHAR(8) NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "product_id" UUID NOT NULL,
  "tag_code" TEXT NOT NULL,
  "count" INTEGER NOT NULL,
  "rebuilt_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "tag_counts_pkey" PRIMARY KEY ("market_id", "product_id", "tag_code"),
  CONSTRAINT "tag_counts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  CONSTRAINT "tag_counts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  CONSTRAINT "tag_counts_tag_code_check" CHECK ("tag_code" ~ '^[a-z][a-z0-9-]{1,39}$'),
  CONSTRAINT "tag_counts_count_check" CHECK ("count" > 0)
);

-- Rebuilt, never edited: a product's rows are deleted and written again together.
GRANT SELECT, INSERT, DELETE ON TABLE "reviews"."tag_counts" TO "mondapac_app";
