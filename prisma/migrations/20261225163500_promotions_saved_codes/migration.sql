-- Marketing phase 1, PR 1.2 part 2: a code a customer has added to their account.
--
-- A row is a note in the customer's list: it takes no use of the code and holds nothing back. A
-- public code is kept as its text, a generated one as its hash only. The one exception to "holds
-- nothing": a generated code for a single order becomes the account's (`exclusive`), and the unique
-- index over those rows lets one account have it, however many add it at once.
-- A new table only: nothing that exists changes.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "promotions"."promotion_saved_codes" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "customer_account_id" UUID NOT NULL,
    "promotion_id" UUID NOT NULL,
    "code" TEXT,
    "code_hash" TEXT,
    "exclusive" BOOLEAN NOT NULL,
    "saved_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "promotion_saved_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "promotion_saved_codes_market_id_customer_account_id_id_idx" ON "promotions"."promotion_saved_codes"("market_id", "customer_account_id", "id" DESC);

-- CreateIndex
CREATE INDEX "promotion_saved_codes_market_id_promotion_id_idx" ON "promotions"."promotion_saved_codes"("market_id", "promotion_id");

-- CreateIndex
CREATE UNIQUE INDEX "promotion_saved_codes_market_id_customer_account_id_code_key" ON "promotions"."promotion_saved_codes"("market_id", "customer_account_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "promotion_saved_codes_market_id_code_hash_customer_account__key" ON "promotions"."promotion_saved_codes"("market_id", "code_hash", "customer_account_id");

-- AddForeignKey
ALTER TABLE "promotions"."promotion_saved_codes" ADD CONSTRAINT "promotion_saved_codes_market_id_promotion_id_fkey" FOREIGN KEY ("market_id", "promotion_id") REFERENCES "promotions"."promotions"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotions"."promotion_saved_codes" ADD CONSTRAINT "promotion_saved_codes_market_id_code_hash_fkey" FOREIGN KEY ("market_id", "code_hash") REFERENCES "promotions"."promotion_batch_codes"("market_id", "code_hash") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written from here.
ALTER TABLE "promotions"."promotion_saved_codes"
  ADD CONSTRAINT "promotion_saved_codes_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "promotion_saved_codes_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "promotion_saved_codes_code_check" CHECK ("code" IS NULL OR "code" ~ '^[A-Z0-9][A-Z0-9-]{3,31}$'),
  -- The text of a public code, or the hash of a generated one; only a generated one can be tied.
  ADD CONSTRAINT "promotion_saved_codes_kind_check" CHECK (
    ("code" IS NULL) <> ("code_hash" IS NULL) AND ("code_hash" IS NOT NULL OR NOT "exclusive"));

-- A single-use code is one account's.
CREATE UNIQUE INDEX "promotion_saved_codes_exclusive_key" ON "promotions"."promotion_saved_codes" ("market_id", "code_hash")
  WHERE "exclusive";

-- A saved code never changes. It is deleted with its account, but a tied one never is: the code of a
-- deleted account ends with it and nobody else can take it. For every role.
CREATE FUNCTION "promotions"."guard_saved_code"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT OLD."exclusive" THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'promotions.promotion_saved_codes: change not allowed'
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "promotion_saved_codes_guard" BEFORE UPDATE OR DELETE ON "promotions"."promotion_saved_codes"
  FOR EACH ROW EXECUTE FUNCTION "promotions"."guard_saved_code"();
CREATE TRIGGER "promotion_saved_codes_no_truncate" BEFORE TRUNCATE ON "promotions"."promotion_saved_codes"
  FOR EACH STATEMENT EXECUTE FUNCTION "promotions"."reject_mutation"();

GRANT SELECT, INSERT, DELETE ON TABLE "promotions"."promotion_saved_codes" TO "mondapac_app";
