-- Language module phase 1 (ADR-0057 decisions 3 and 4): every stored text is keyed by the bare
-- language code. The launch Market's texts move from the region tag "en-AU" to "en", the value
-- config/markets/AU.json now names as `defaultLocale`. Only the key changes, never a text.
--
-- Covered: every `locale` column of the platform and every JSONB column that maps a locale to a
-- text (catalogue names, labels, descriptions, help texts; the working copy and the frozen
-- attribute values, at any depth). Not covered, on purpose: outbox payloads and audit rows (a
-- record of the past), and the seller's sealed About text (encrypted: `parseStoreContent` reads a
-- region tag as its language and the next save seals it under "en").
--
-- If a table or document already holds both "en-AU" and "en", the migration stops before it
-- changes anything (no text is overwritten or merged), and again at the end if anything is still keyed
-- "en-AU". The insert-only guards of the touched tables are switched off and on again inside
-- this transaction, as 20261104030000_catalog_variant_number does.
SET lock_timeout = '5s';

-- Renames the key "en-AU" to "en" in every object of a JSON document, at any depth, unless the
-- object already has "en".
CREATE FUNCTION pg_temp.rename_locale_key(doc jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  RETURN CASE jsonb_typeof(doc)
    WHEN 'object' THEN (
      SELECT coalesce(jsonb_object_agg(
        CASE WHEN e.key = 'en-AU' AND NOT doc ? 'en' THEN 'en' ELSE e.key END,
        pg_temp.rename_locale_key(e.value)), '{}'::jsonb)
      FROM jsonb_each(doc) AS e)
    WHEN 'array' THEN (
      SELECT coalesce(jsonb_agg(pg_temp.rename_locale_key(a.value) ORDER BY a.ord), '[]'::jsonb)
      FROM jsonb_array_elements(doc) WITH ORDINALITY AS a(value, ord))
    ELSE doc
  END;
END
$$;

-- Whether an object of a JSON document holds both "en-AU" and "en".
CREATE FUNCTION pg_temp.has_both_keys(doc jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  RETURN CASE jsonb_typeof(doc)
    WHEN 'object' THEN (doc ? 'en-AU' AND doc ? 'en')
      OR EXISTS (SELECT 1 FROM jsonb_each(doc) AS e WHERE pg_temp.has_both_keys(e.value))
    WHEN 'array' THEN
      EXISTS (SELECT 1 FROM jsonb_array_elements(doc) AS a WHERE pg_temp.has_both_keys(a.value))
    ELSE false
  END;
END
$$;

-- Whether a JSON document still holds the key "en-AU" anywhere.
CREATE FUNCTION pg_temp.has_locale_key(doc jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  RETURN CASE jsonb_typeof(doc)
    WHEN 'object' THEN doc ? 'en-AU'
      OR EXISTS (SELECT 1 FROM jsonb_each(doc) AS e WHERE pg_temp.has_locale_key(e.value))
    WHEN 'array' THEN
      EXISTS (SELECT 1 FROM jsonb_array_elements(doc) AS a WHERE pg_temp.has_locale_key(a.value))
    ELSE false
  END;
END
$$;

-- The search document CHECK named a region tag; a bare language code is now the key.
ALTER TABLE "search"."offer_documents" DROP CONSTRAINT "offer_documents_locale_check";
ALTER TABLE "search"."offer_documents"
  ADD CONSTRAINT "offer_documents_locale_check" CHECK ("locale" ~ '^[a-z]{2,3}(-[A-Z][a-z]{3})?(-[A-Z]{2})?$');

-- Both keys in one place would make the move overwrite or merge texts, which needs a person to
-- decide: the whole migration stops before it changes anything. (Today only "en-AU" is written:
-- it is the only locale the Market config allowed.)
DO $conflicts$
DECLARE
  found bigint;
BEGIN
  SELECT (SELECT count(*) FROM (SELECT 1 FROM "blog"."category_names" GROUP BY "market_id"
            HAVING bool_or("locale" = 'en-AU') AND bool_or("locale" = 'en')) AS m) +
         (SELECT count(*) FROM (SELECT 1 FROM "catalog"."business_activity_names" GROUP BY "market_id"
            HAVING bool_or("locale" = 'en-AU') AND bool_or("locale" = 'en')) AS m) +
         (SELECT count(*) FROM (SELECT 1 FROM "catalog"."culture_names" GROUP BY "market_id"
            HAVING bool_or("locale" = 'en-AU') AND bool_or("locale" = 'en')) AS m) +
         (SELECT count(*) FROM (SELECT 1 FROM "catalog"."platform_category_revision_names" GROUP BY "market_id"
            HAVING bool_or("locale" = 'en-AU') AND bool_or("locale" = 'en')) AS m) +
         (SELECT count(*) FROM (SELECT 1 FROM "catalog"."platform_category_revision_texts" GROUP BY "market_id"
            HAVING bool_or("locale" = 'en-AU') AND bool_or("locale" = 'en')) AS m) +
         (SELECT count(*) FROM (SELECT 1 FROM "catalog"."product_revision_texts" GROUP BY "market_id"
            HAVING bool_or("locale" = 'en-AU') AND bool_or("locale" = 'en')) AS m) +
         (SELECT count(*) FROM (SELECT 1 FROM "catalog"."seller_category_names" GROUP BY "market_id"
            HAVING bool_or("locale" = 'en-AU') AND bool_or("locale" = 'en')) AS m) +
         (SELECT count(*) FROM (SELECT 1 FROM "catalog"."topic_terms" GROUP BY "market_id"
            HAVING bool_or("locale" = 'en-AU') AND bool_or("locale" = 'en')) AS m) +
         (SELECT count(*) FROM (SELECT 1 FROM "sellers"."service_area_names" GROUP BY "market_id"
            HAVING bool_or("locale" = 'en-AU') AND bool_or("locale" = 'en')) AS m) +
         (SELECT count(*) FROM (SELECT 1 FROM "certification"."type_revision_texts" GROUP BY "market_id"
            HAVING bool_or("locale" = 'en-AU') AND bool_or("locale" = 'en')) AS m) +
         (SELECT count(*) FROM "catalog"."attribute_definition_revisions" WHERE pg_temp.has_both_keys("names") OR pg_temp.has_both_keys("help_text")) +
         (SELECT count(*) FROM "catalog"."attribute_definition_revision_options" WHERE pg_temp.has_both_keys("labels")) +
         (SELECT count(*) FROM "catalog"."attribute_family_revisions" WHERE pg_temp.has_both_keys("names") OR pg_temp.has_both_keys("groups")) +
         (SELECT count(*) FROM "catalog"."product_revisions" WHERE pg_temp.has_both_keys("attribute_values")) +
         (SELECT count(*) FROM "catalog"."product_revision_variants" WHERE pg_temp.has_both_keys("labels")) +
         (SELECT count(*) FROM "catalog"."product_working_copies" WHERE pg_temp.has_both_keys("content")) +
         (SELECT count(*) FROM "catalog"."offers" WHERE pg_temp.has_both_keys("description")) +
         (SELECT count(*) FROM "catalog"."offer_pending_changes" WHERE pg_temp.has_both_keys("proposed_description")) +
         (SELECT count(*) FROM "catalog"."offer_history" WHERE pg_temp.has_both_keys("description")) +
         (SELECT count(*) FROM "catalog"."category_proposals" WHERE pg_temp.has_both_keys("names") OR pg_temp.has_both_keys("descriptions")) +
         (SELECT count(*) FROM "catalog"."variant_type_setting_revisions" WHERE pg_temp.has_both_keys("seller_help"))
    INTO found;
  IF found > 0 THEN
    RAISE EXCEPTION '% tables or documents hold both "en-AU" and "en" texts', found;
  END IF;
END
$conflicts$;

-- certification: claim_terms points at type_revision_texts by (market, revision, locale) with ON
-- UPDATE RESTRICT, so the text row is copied under the new key, the terms are moved, and the old
-- text row is removed.
ALTER TABLE "certification"."type_revision_texts" DISABLE TRIGGER USER;
ALTER TABLE "certification"."claim_terms" DISABLE TRIGGER USER;
INSERT INTO "certification"."type_revision_texts"
  ("market_id", "tenant_id", "type_revision_id", "locale", "name", "customer_description")
SELECT "market_id", "tenant_id", "type_revision_id", 'en', "name", "customer_description"
FROM "certification"."type_revision_texts"
WHERE "locale" = 'en-AU';
UPDATE "certification"."claim_terms" SET "locale" = 'en' WHERE "locale" = 'en-AU';
DELETE FROM "certification"."type_revision_texts" WHERE "locale" = 'en-AU';
ALTER TABLE "certification"."claim_terms" ENABLE TRIGGER USER;
ALTER TABLE "certification"."type_revision_texts" ENABLE TRIGGER USER;

-- Tables with a locale column: the row moves to the new key.
ALTER TABLE "blog"."category_names" DISABLE TRIGGER USER;
UPDATE "blog"."category_names" SET "locale" = 'en' WHERE "locale" = 'en-AU';
ALTER TABLE "blog"."category_names" ENABLE TRIGGER USER;

ALTER TABLE "catalog"."business_activity_names" DISABLE TRIGGER USER;
UPDATE "catalog"."business_activity_names" SET "locale" = 'en' WHERE "locale" = 'en-AU';
ALTER TABLE "catalog"."business_activity_names" ENABLE TRIGGER USER;

ALTER TABLE "catalog"."culture_names" DISABLE TRIGGER USER;
UPDATE "catalog"."culture_names" SET "locale" = 'en' WHERE "locale" = 'en-AU';
ALTER TABLE "catalog"."culture_names" ENABLE TRIGGER USER;

ALTER TABLE "catalog"."platform_category_revision_names" DISABLE TRIGGER USER;
UPDATE "catalog"."platform_category_revision_names" SET "locale" = 'en' WHERE "locale" = 'en-AU';
ALTER TABLE "catalog"."platform_category_revision_names" ENABLE TRIGGER USER;

ALTER TABLE "catalog"."platform_category_revision_texts" DISABLE TRIGGER USER;
UPDATE "catalog"."platform_category_revision_texts" SET "locale" = 'en' WHERE "locale" = 'en-AU';
ALTER TABLE "catalog"."platform_category_revision_texts" ENABLE TRIGGER USER;

ALTER TABLE "catalog"."product_revision_texts" DISABLE TRIGGER USER;
UPDATE "catalog"."product_revision_texts" SET "locale" = 'en' WHERE "locale" = 'en-AU';
ALTER TABLE "catalog"."product_revision_texts" ENABLE TRIGGER USER;

ALTER TABLE "catalog"."seller_category_names" DISABLE TRIGGER USER;
UPDATE "catalog"."seller_category_names" SET "locale" = 'en' WHERE "locale" = 'en-AU';
ALTER TABLE "catalog"."seller_category_names" ENABLE TRIGGER USER;

ALTER TABLE "catalog"."topic_terms" DISABLE TRIGGER USER;
UPDATE "catalog"."topic_terms" SET "locale" = 'en' WHERE "locale" = 'en-AU';
ALTER TABLE "catalog"."topic_terms" ENABLE TRIGGER USER;

ALTER TABLE "sellers"."service_area_names" DISABLE TRIGGER USER;
UPDATE "sellers"."service_area_names" SET "locale" = 'en' WHERE "locale" = 'en-AU';
ALTER TABLE "sellers"."service_area_names" ENABLE TRIGGER USER;

ALTER TABLE "reviews"."product_reviews" DISABLE TRIGGER USER;
UPDATE "reviews"."product_reviews" SET "locale" = 'en' WHERE "locale" = 'en-AU';
ALTER TABLE "reviews"."product_reviews" ENABLE TRIGGER USER;

ALTER TABLE "search"."offer_documents" DISABLE TRIGGER USER;
UPDATE "search"."offer_documents" SET "locale" = 'en' WHERE "locale" = 'en-AU';
ALTER TABLE "search"."offer_documents" ENABLE TRIGGER USER;

ALTER TABLE "identity"."accounts" DISABLE TRIGGER USER;
UPDATE "identity"."accounts" SET "locale" = 'en' WHERE "locale" = 'en-AU';
ALTER TABLE "identity"."accounts" ENABLE TRIGGER USER;

-- JSONB columns that map a locale to a text, at any depth.
ALTER TABLE "catalog"."attribute_definition_revisions" DISABLE TRIGGER USER;
UPDATE "catalog"."attribute_definition_revisions" SET "names" = pg_temp.rename_locale_key("names"), "help_text" = pg_temp.rename_locale_key("help_text")
WHERE pg_temp.has_locale_key("names") OR pg_temp.has_locale_key("help_text");
ALTER TABLE "catalog"."attribute_definition_revisions" ENABLE TRIGGER USER;

ALTER TABLE "catalog"."attribute_definition_revision_options" DISABLE TRIGGER USER;
UPDATE "catalog"."attribute_definition_revision_options" SET "labels" = pg_temp.rename_locale_key("labels")
WHERE pg_temp.has_locale_key("labels");
ALTER TABLE "catalog"."attribute_definition_revision_options" ENABLE TRIGGER USER;

ALTER TABLE "catalog"."attribute_family_revisions" DISABLE TRIGGER USER;
UPDATE "catalog"."attribute_family_revisions" SET "names" = pg_temp.rename_locale_key("names"), "groups" = pg_temp.rename_locale_key("groups")
WHERE pg_temp.has_locale_key("names") OR pg_temp.has_locale_key("groups");
ALTER TABLE "catalog"."attribute_family_revisions" ENABLE TRIGGER USER;

ALTER TABLE "catalog"."product_revisions" DISABLE TRIGGER USER;
UPDATE "catalog"."product_revisions" SET "attribute_values" = pg_temp.rename_locale_key("attribute_values")
WHERE pg_temp.has_locale_key("attribute_values");
ALTER TABLE "catalog"."product_revisions" ENABLE TRIGGER USER;

ALTER TABLE "catalog"."product_revision_variants" DISABLE TRIGGER USER;
UPDATE "catalog"."product_revision_variants" SET "labels" = pg_temp.rename_locale_key("labels")
WHERE pg_temp.has_locale_key("labels");
ALTER TABLE "catalog"."product_revision_variants" ENABLE TRIGGER USER;

ALTER TABLE "catalog"."product_working_copies" DISABLE TRIGGER USER;
UPDATE "catalog"."product_working_copies" SET "content" = pg_temp.rename_locale_key("content")
WHERE pg_temp.has_locale_key("content");
ALTER TABLE "catalog"."product_working_copies" ENABLE TRIGGER USER;

ALTER TABLE "catalog"."offers" DISABLE TRIGGER USER;
UPDATE "catalog"."offers" SET "description" = pg_temp.rename_locale_key("description")
WHERE pg_temp.has_locale_key("description");
ALTER TABLE "catalog"."offers" ENABLE TRIGGER USER;

ALTER TABLE "catalog"."offer_pending_changes" DISABLE TRIGGER USER;
UPDATE "catalog"."offer_pending_changes" SET "proposed_description" = pg_temp.rename_locale_key("proposed_description")
WHERE pg_temp.has_locale_key("proposed_description");
ALTER TABLE "catalog"."offer_pending_changes" ENABLE TRIGGER USER;

ALTER TABLE "catalog"."offer_history" DISABLE TRIGGER USER;
UPDATE "catalog"."offer_history" SET "description" = pg_temp.rename_locale_key("description")
WHERE pg_temp.has_locale_key("description");
ALTER TABLE "catalog"."offer_history" ENABLE TRIGGER USER;

ALTER TABLE "catalog"."category_proposals" DISABLE TRIGGER USER;
UPDATE "catalog"."category_proposals" SET "names" = pg_temp.rename_locale_key("names"), "descriptions" = pg_temp.rename_locale_key("descriptions")
WHERE pg_temp.has_locale_key("names") OR pg_temp.has_locale_key("descriptions");
ALTER TABLE "catalog"."category_proposals" ENABLE TRIGGER USER;

ALTER TABLE "catalog"."variant_type_setting_revisions" DISABLE TRIGGER USER;
UPDATE "catalog"."variant_type_setting_revisions" SET "seller_help" = pg_temp.rename_locale_key("seller_help")
WHERE pg_temp.has_locale_key("seller_help");
ALTER TABLE "catalog"."variant_type_setting_revisions" ENABLE TRIGGER USER;

-- Nothing may still be keyed "en-AU": a row left behind stops the whole migration.
DO $check$
DECLARE
  left_behind bigint;
BEGIN
  SELECT (SELECT count(*) FROM "blog"."category_names" WHERE "locale" = 'en-AU') + 
         (SELECT count(*) FROM "catalog"."business_activity_names" WHERE "locale" = 'en-AU') + 
         (SELECT count(*) FROM "catalog"."culture_names" WHERE "locale" = 'en-AU') + 
         (SELECT count(*) FROM "catalog"."platform_category_revision_names" WHERE "locale" = 'en-AU') + 
         (SELECT count(*) FROM "catalog"."platform_category_revision_texts" WHERE "locale" = 'en-AU') + 
         (SELECT count(*) FROM "catalog"."product_revision_texts" WHERE "locale" = 'en-AU') + 
         (SELECT count(*) FROM "catalog"."seller_category_names" WHERE "locale" = 'en-AU') + 
         (SELECT count(*) FROM "catalog"."topic_terms" WHERE "locale" = 'en-AU') + 
         (SELECT count(*) FROM "sellers"."service_area_names" WHERE "locale" = 'en-AU') + 
         (SELECT count(*) FROM "reviews"."product_reviews" WHERE "locale" = 'en-AU') + 
         (SELECT count(*) FROM "search"."offer_documents" WHERE "locale" = 'en-AU') + 
         (SELECT count(*) FROM "identity"."accounts" WHERE "locale" = 'en-AU') + 
         (SELECT count(*) FROM "certification"."type_revision_texts" WHERE "locale" = 'en-AU') + 
         (SELECT count(*) FROM "certification"."claim_terms" WHERE "locale" = 'en-AU') + 
         (SELECT count(*) FROM "catalog"."attribute_definition_revisions" WHERE pg_temp.has_locale_key("names") OR pg_temp.has_locale_key("help_text")) + 
         (SELECT count(*) FROM "catalog"."attribute_definition_revision_options" WHERE pg_temp.has_locale_key("labels")) + 
         (SELECT count(*) FROM "catalog"."attribute_family_revisions" WHERE pg_temp.has_locale_key("names") OR pg_temp.has_locale_key("groups")) + 
         (SELECT count(*) FROM "catalog"."product_revisions" WHERE pg_temp.has_locale_key("attribute_values")) + 
         (SELECT count(*) FROM "catalog"."product_revision_variants" WHERE pg_temp.has_locale_key("labels")) + 
         (SELECT count(*) FROM "catalog"."product_working_copies" WHERE pg_temp.has_locale_key("content")) + 
         (SELECT count(*) FROM "catalog"."offers" WHERE pg_temp.has_locale_key("description")) + 
         (SELECT count(*) FROM "catalog"."offer_pending_changes" WHERE pg_temp.has_locale_key("proposed_description")) + 
         (SELECT count(*) FROM "catalog"."offer_history" WHERE pg_temp.has_locale_key("description")) + 
         (SELECT count(*) FROM "catalog"."category_proposals" WHERE pg_temp.has_locale_key("names") OR pg_temp.has_locale_key("descriptions")) + 
         (SELECT count(*) FROM "catalog"."variant_type_setting_revisions" WHERE pg_temp.has_locale_key("seller_help"))
    INTO left_behind;
  IF left_behind > 0 THEN
    RAISE EXCEPTION '% rows are still keyed "en-AU": both "en-AU" and "en" exist', left_behind;
  END IF;
END
$check$;

DROP FUNCTION pg_temp.has_both_keys(jsonb);
DROP FUNCTION pg_temp.has_locale_key(jsonb);
DROP FUNCTION pg_temp.rename_locale_key(jsonb);
