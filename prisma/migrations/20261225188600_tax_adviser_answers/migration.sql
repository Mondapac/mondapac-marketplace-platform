-- The tax adviser's answers and one lock per topic (ADR-0073 decision 4; tax section PR 1.7): two new
-- tables, nothing existing is changed and nothing is backfilled, so every topic starts closed. The node of
-- the release before knows neither table and reads `promotions.gstRulingConfirmed` of its own settings,
-- which is off, so it gives the same "closed" answer during the roll-out.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "tax"."adviser_answers" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "verdict" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "adviser_name" TEXT NOT NULL,
    "adviser_number" TEXT NOT NULL,
    "answered_on" DATE NOT NULL,
    "letter_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID NOT NULL,
    "recorded_at" TIMESTAMPTZ(6),
    "recorded_by" UUID,
    "record_reason" TEXT,
    "ended_at" TIMESTAMPTZ(6),
    "ended_by" UUID,
    "withdraw_reason" TEXT,

    CONSTRAINT "adviser_answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax"."adviser_letters" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "object_key" TEXT NOT NULL,
    "data_key_envelope" TEXT NOT NULL,
    "stored_sha256" BYTEA NOT NULL,
    "media_type" TEXT NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "uploaded_by" UUID NOT NULL,
    "uploaded_at" TIMESTAMPTZ(6) NOT NULL,
    "purged_at" TIMESTAMPTZ(6),

    CONSTRAINT "adviser_letters_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "adviser_answers_market_id_created_at_id_idx" ON "tax"."adviser_answers"("market_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "adviser_answers_market_id_letter_id_idx" ON "tax"."adviser_answers"("market_id", "letter_id");

-- CreateIndex
CREATE INDEX "adviser_letters_market_id_uploaded_at_idx" ON "tax"."adviser_letters"("market_id", "uploaded_at");

-- CreateIndex
CREATE UNIQUE INDEX "adviser_letters_market_id_id_key" ON "tax"."adviser_letters"("market_id", "id");

-- AddForeignKey
ALTER TABLE "tax"."adviser_answers" ADD CONSTRAINT "adviser_answers_market_id_letter_id_fkey" FOREIGN KEY ("market_id", "letter_id") REFERENCES "tax"."adviser_letters"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-written: CHECKs. The topics are the closed list of `tax/domain/adviser-topic.ts`; a new one
-- comes with a migration.
ALTER TABLE "tax"."adviser_letters"
  ADD CONSTRAINT "adviser_letters_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "adviser_letters_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "adviser_letters_object_key_check" CHECK (
    "object_key" = 'tax/adviser-letters/' || "id"::text),
  ADD CONSTRAINT "adviser_letters_data_key_envelope_check" CHECK (
    "data_key_envelope" ~ '^v[1-9][0-9]*\.[A-Za-z0-9_-]+$'
    AND char_length("data_key_envelope") BETWEEN 41 AND 512),
  ADD CONSTRAINT "adviser_letters_stored_sha256_check" CHECK (octet_length("stored_sha256") = 32),
  ADD CONSTRAINT "adviser_letters_media_type_check" CHECK (
    "media_type" IN ('application/pdf', 'image/jpeg')),
  ADD CONSTRAINT "adviser_letters_byte_size_check" CHECK ("byte_size" BETWEEN 1 AND 20971520);

ALTER TABLE "tax"."adviser_answers"
  ADD CONSTRAINT "adviser_answers_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "adviser_answers_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "adviser_answers_topic_check" CHECK ("topic" IN (
    'own-registration', 'unregistered-sellers', 'tax-invoice', 'adjustment-document', 'commission',
    'delivery', 'platform-discounts', 'gifts-and-credit', 'costs', 'accounting-method')),
  ADD CONSTRAINT "adviser_answers_verdict_check" CHECK ("verdict" IN ('confirmed', 'must-change')),
  ADD CONSTRAINT "adviser_answers_texts_check" CHECK (
    char_length("answer") BETWEEN 1 AND 4000
    AND char_length("adviser_name") BETWEEN 1 AND 200
    AND char_length("adviser_number") BETWEEN 1 AND 32
    AND char_length("record_reason") BETWEEN 10 AND 500
    AND char_length("withdraw_reason") BETWEEN 10 AND 500),
  ADD CONSTRAINT "adviser_answers_answered_on_check" CHECK ("answered_on" >= DATE '2000-01-01'),
  -- The step a row is at says exactly which of its columns are filled, and its version.
  ADD CONSTRAINT "adviser_answers_status_check" CHECK (
    "status" IN ('draft', 'recorded', 'replaced', 'withdrawn')
    AND "version" = CASE "status" WHEN 'draft' THEN 1 WHEN 'recorded' THEN 2 ELSE 3 END),
  ADD CONSTRAINT "adviser_answers_recorded_check" CHECK (
    ("status" <> 'draft') = ("recorded_at" IS NOT NULL)
    AND ("status" <> 'draft') = ("recorded_by" IS NOT NULL)
    AND ("status" <> 'draft') = ("record_reason" IS NOT NULL)),
  ADD CONSTRAINT "adviser_answers_ended_check" CHECK (
    ("status" IN ('replaced', 'withdrawn')) = ("ended_at" IS NOT NULL)
    AND ("status" IN ('replaced', 'withdrawn')) = ("ended_by" IS NOT NULL)
    AND ("status" = 'withdrawn') = ("withdraw_reason" IS NOT NULL));

-- Hand-written: one prepared and one recorded answer per topic (Prisma does not model a partial index).
-- The second one also serves the read of the open topics.
CREATE UNIQUE INDEX "adviser_answers_market_id_topic_draft_key"
  ON "tax"."adviser_answers" ("market_id", "topic") WHERE "status" = 'draft';
CREATE UNIQUE INDEX "adviser_answers_market_id_topic_recorded_key"
  ON "tax"."adviser_answers" ("market_id", "topic") WHERE "status" = 'recorded';

-- Hand-written: an answer is inserted as a draft, a draft is recorded or removed, a recorded answer only
-- ends, and nothing else of a row ever changes (ADR-0073 decision 10.5), for every role.
CREATE FUNCTION "tax"."guard_adviser_answer"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  recording constant text[] := ARRAY['status', 'version', 'recorded_at', 'recorded_by', 'record_reason'];
  ending constant text[] := ARRAY['status', 'version', 'ended_at', 'ended_by', 'withdraw_reason'];
  allowed text[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" = 'draft' THEN
      -- The lock makes a purge of the letter wait, and an answer wait for a purge.
      IF NEW."letter_id" IS NOT NULL THEN
        PERFORM 1 FROM "tax"."adviser_letters" AS l
          WHERE l."market_id" = NEW."market_id" AND l."id" = NEW."letter_id" AND l."purged_at" IS NULL
          FOR SHARE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'tax.adviser_answers: the letter is not kept'
            USING ERRCODE = 'restrict_violation';
        END IF;
      END IF;
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD."status" = 'draft' THEN RETURN OLD; END IF;
  ELSE
    allowed := CASE
      WHEN OLD."status" = 'draft' AND NEW."status" = 'recorded' THEN recording
      WHEN OLD."status" = 'recorded' AND NEW."status" IN ('replaced', 'withdrawn') THEN ending
    END;
    IF allowed IS NOT NULL AND to_jsonb(NEW) - allowed = to_jsonb(OLD) - allowed THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'tax.adviser_answers: % of a % answer is not allowed', TG_OP,
    CASE WHEN TG_OP = 'INSERT' THEN NEW."status" ELSE OLD."status" END
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "adviser_answers_guard" BEFORE INSERT OR UPDATE OR DELETE ON "tax"."adviser_answers"
  FOR EACH ROW EXECUTE FUNCTION "tax"."guard_adviser_answer"();
CREATE TRIGGER "adviser_answers_no_truncate" BEFORE TRUNCATE ON "tax"."adviser_answers"
  FOR EACH STATEMENT EXECUTE FUNCTION "tax"."reject_truncate"();

-- Hand-written: of a letter only the time its content was removed is ever written, once, and never while
-- an answer that is prepared or recorded names it. A letter an answer names keeps its row (foreign key).
CREATE FUNCTION "tax"."guard_adviser_letter"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD."purged_at" IS NULL AND to_jsonb(NEW) - 'purged_at' = to_jsonb(OLD) - 'purged_at'
    AND NOT EXISTS (
      SELECT 1 FROM "tax"."adviser_answers" AS a
      WHERE a."market_id" = OLD."market_id" AND a."letter_id" = OLD."id"
        AND a."status" IN ('draft', 'recorded')) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'tax.adviser_letters: this change of a letter is not allowed'
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "adviser_letters_guard" BEFORE UPDATE ON "tax"."adviser_letters"
  FOR EACH ROW EXECUTE FUNCTION "tax"."guard_adviser_letter"();
CREATE TRIGGER "adviser_letters_no_truncate" BEFORE TRUNCATE ON "tax"."adviser_letters"
  FOR EACH STATEMENT EXECUTE FUNCTION "tax"."reject_truncate"();

-- Grants (database-designer), to mondapac_app only.
GRANT SELECT, INSERT, DELETE, UPDATE ("status", "version", "recorded_at", "recorded_by",
  "record_reason", "ended_at", "ended_by", "withdraw_reason")
  ON TABLE "tax"."adviser_answers" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE, UPDATE ("purged_at") ON TABLE "tax"."adviser_letters" TO "mondapac_app";

COMMIT;
