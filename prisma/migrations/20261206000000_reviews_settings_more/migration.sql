-- Reviews v2 phase 0, PR 1b (settings proposal of 5 Dec 2026, section 2):
-- 1. The Market's reviews blocked words, per language, in their own table (a word is not a setting
--    value: values are at most 64 characters and one per code). A word is removed, never deleted:
--    the row keeps who added it, who removed it and when.
-- 2. A seller rating question an admin switched off is not asked: its answer is NULL. The reason
--    is still allowed only when "arrived OK" was answered no.
-- 3. The seller summary counts the answers given to each question, so a share is of the answers.
SET lock_timeout = '5s';

-- 1. Blocked words.
CREATE TABLE "settings"."reviews_blocked_words" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "language" VARCHAR(3) NOT NULL,
    "word" TEXT NOT NULL,
    "added_at" TIMESTAMPTZ(6) NOT NULL,
    "added_by_account_id" UUID NOT NULL,
    "removed_at" TIMESTAMPTZ(6),
    "removed_by_account_id" UUID,

    CONSTRAINT "reviews_blocked_words_pkey" PRIMARY KEY ("market_id","id")
);

-- One live row of a word per language; a removed word may be added again (a new row).
CREATE UNIQUE INDEX "reviews_blocked_words_live_key" ON "settings"."reviews_blocked_words"
  ("market_id", "language", "word") WHERE "removed_at" IS NULL;

ALTER TABLE "settings"."reviews_blocked_words"
  ADD CONSTRAINT "reviews_blocked_words_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "reviews_blocked_words_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "reviews_blocked_words_language_check" CHECK ("language" ~ '^[a-z]{2,3}$'),
  ADD CONSTRAINT "reviews_blocked_words_word_check" CHECK (
    char_length("word") BETWEEN 2 AND 64 AND "word" = btrim("word") AND "word" = lower("word")),
  ADD CONSTRAINT "reviews_blocked_words_removed_check" CHECK (
    ("removed_at" IS NULL) = ("removed_by_account_id" IS NULL)
    AND ("removed_at" IS NULL OR "removed_at" >= "added_at"));

-- A word is never deleted, and a removal is final (a new row adds the word again).
CREATE FUNCTION "settings"."reviews_blocked_words_guard_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD."removed_at" IS NOT NULL THEN
    RAISE EXCEPTION 'settings.reviews_blocked_words: a removed word stays removed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;

CREATE TRIGGER "reviews_blocked_words_guard_update" BEFORE UPDATE ON "settings"."reviews_blocked_words"
  FOR EACH ROW EXECUTE FUNCTION "settings"."reviews_blocked_words_guard_update"();
CREATE TRIGGER "reviews_blocked_words_no_delete" BEFORE DELETE ON "settings"."reviews_blocked_words"
  FOR EACH ROW EXECUTE FUNCTION "settings"."reject_mutation"();
CREATE TRIGGER "reviews_blocked_words_no_truncate" BEFORE TRUNCATE ON "settings"."reviews_blocked_words"
  FOR EACH STATEMENT EXECUTE FUNCTION "settings"."reject_mutation"();

GRANT SELECT, INSERT, UPDATE ("removed_at", "removed_by_account_id") ON TABLE "settings"."reviews_blocked_words" TO "mondapac_app";

-- 2. Seller rating questions that were not asked.
ALTER TABLE "reviews"."seller_ratings"
  ALTER COLUMN "as_described" DROP NOT NULL,
  ALTER COLUMN "arrived_ok" DROP NOT NULL,
  DROP CONSTRAINT "seller_ratings_reason_check",
  -- IS FALSE, not = false: a NULL answer must not let a reason through.
  ADD CONSTRAINT "seller_ratings_reason_check" CHECK ("reason_code" IS NULL OR ("arrived_ok" IS FALSE AND "reason_code" IN ('damaged', 'missing-items', 'temperature', 'other')));

-- 3. The answers each share is of. Every rating so far answered both questions.
ALTER TABLE "reviews"."rating_summaries"
  ADD COLUMN "as_described_answered" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "arrived_ok_answered" INTEGER NOT NULL DEFAULT 0;

UPDATE "reviews"."rating_summaries"
   SET "as_described_answered" = "rated_seller_orders",
       "arrived_ok_answered" = "rated_seller_orders"
 WHERE "subject_kind" = 'seller';

ALTER TABLE "reviews"."rating_summaries"
  ALTER COLUMN "as_described_answered" DROP DEFAULT,
  ALTER COLUMN "arrived_ok_answered" DROP DEFAULT,
  DROP CONSTRAINT "rating_summaries_seller_columns_check",
  ADD CONSTRAINT "rating_summaries_seller_columns_check" CHECK (
    CASE "subject_kind"
      WHEN 'product' THEN "rated_seller_orders" = 0 AND "satisfied_count" = 0 AND "as_described_yes" = 0 AND "arrived_ok_yes" = 0
        AND "as_described_answered" = 0 AND "arrived_ok_answered" = 0
      ELSE "rated_seller_orders" = "count"
        AND "satisfied_count" BETWEEN 0 AND "count"
        AND "as_described_answered" BETWEEN 0 AND "count"
        AND "arrived_ok_answered" BETWEEN 0 AND "count"
        AND "as_described_yes" BETWEEN 0 AND "as_described_answered"
        AND "arrived_ok_yes" BETWEEN 0 AND "arrived_ok_answered"
        AND "satisfied_count" = "histogram_4" + "histogram_5"
    END);

GRANT UPDATE ("as_described_answered", "arrived_ok_answered") ON TABLE "reviews"."rating_summaries" TO "mondapac_app";
