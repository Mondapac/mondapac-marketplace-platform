-- Reverses 20261207000000_catalog_ai_listing_suggestions. Drops the stored fingerprints: revisions
-- submitted afterwards get no provenance (NULL) until the table is back; revisions already stored
-- keep theirs.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "catalog"."ai_listing_suggestions";
