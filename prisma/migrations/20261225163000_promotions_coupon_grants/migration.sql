-- Marketing phase 1, PR 1.2: personal coupons.
--
-- promotion_coupon_grants says that one generated code (promotion_batch_codes) is one customer's
-- coupon, where it came from and until when it is good. How often it may be used and by which orders
-- it was stays where it is for every code (max_uses, uses, promotion_code_uses): the state of a
-- coupon is worked out from those, never stored a second time here.
-- A new table only: nothing that exists changes.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "promotions"."promotion_coupon_grants" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "customer_account_id" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "source_ref" TEXT,
    "issue_key" TEXT NOT NULL,
    "amount_minor" BIGINT,
    "test_mode" BOOLEAN NOT NULL,
    "ends_at" TIMESTAMPTZ(6),
    "granted_at" TIMESTAMPTZ(6) NOT NULL,
    "granted_by_account_id" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by_account_id" UUID,
    "cancel_reason" TEXT,

    CONSTRAINT "promotion_coupon_grants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "promotion_coupon_grants_market_id_customer_account_id_id_idx" ON "promotions"."promotion_coupon_grants"("market_id", "customer_account_id", "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "promotion_coupon_grants_market_id_code_hash_key" ON "promotions"."promotion_coupon_grants"("market_id", "code_hash");

-- CreateIndex
CREATE UNIQUE INDEX "promotion_coupon_grants_market_id_source_issue_key_key" ON "promotions"."promotion_coupon_grants"("market_id", "source", "issue_key");

-- AddForeignKey
ALTER TABLE "promotions"."promotion_coupon_grants" ADD CONSTRAINT "promotion_coupon_grants_market_id_code_hash_fkey" FOREIGN KEY ("market_id", "code_hash") REFERENCES "promotions"."promotion_batch_codes"("market_id", "code_hash") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written from here.
ALTER TABLE "promotions"."promotion_coupon_grants"
  ADD CONSTRAINT "promotion_coupon_grants_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "promotion_coupon_grants_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "promotion_coupon_grants_source_check" CHECK ("source" IN ('GIFT', 'APOLOGY', 'PACK', 'POINTS', 'INVITE')),
  ADD CONSTRAINT "promotion_coupon_grants_source_ref_check" CHECK ("source_ref" IS NULL OR "source_ref" ~ '^[A-Za-z0-9:_-]{1,100}$'),
  ADD CONSTRAINT "promotion_coupon_grants_issue_key_check" CHECK ("issue_key" ~ '^[A-Za-z0-9:_-]{8,100}$'),
  ADD CONSTRAINT "promotion_coupon_grants_amount_check" CHECK ("amount_minor" IS NULL OR "amount_minor" >= 1),
  ADD CONSTRAINT "promotion_coupon_grants_ends_at_check" CHECK ("ends_at" IS NULL OR "ends_at" > "granted_at"),
  -- A gift and an apology are a person's decision; the other sources are the system's.
  ADD CONSTRAINT "promotion_coupon_grants_granted_by_check" CHECK (("source" IN ('GIFT', 'APOLOGY')) = ("granted_by_account_id" IS NOT NULL)),
  ADD CONSTRAINT "promotion_coupon_grants_cancel_check" CHECK (
    CASE
      WHEN "cancelled_at" IS NULL THEN "cancel_reason" IS NULL AND "cancelled_by_account_id" IS NULL
      ELSE "cancelled_at" >= "granted_at"
        AND COALESCE("cancel_reason" IN ('ADMIN', 'ACCOUNT_DELETED'), false)
        AND ("cancel_reason" = 'ADMIN') = ("cancelled_by_account_id" IS NOT NULL)
    END);

-- A coupon is inserted open, never deleted, and changes once: it is cancelled. For every role.
CREATE TRIGGER "promotion_coupon_grants_no_delete" BEFORE DELETE ON "promotions"."promotion_coupon_grants"
  FOR EACH ROW EXECUTE FUNCTION "promotions"."reject_mutation"();
CREATE TRIGGER "promotion_coupon_grants_no_truncate" BEFORE TRUNCATE ON "promotions"."promotion_coupon_grants"
  FOR EACH STATEMENT EXECUTE FUNCTION "promotions"."reject_mutation"();
CREATE FUNCTION "promotions"."guard_coupon_grant"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."cancelled_at" IS NULL THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'promotions.promotion_coupon_grants: a coupon is inserted open'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."cancelled_at" IS NULL AND NEW."cancelled_at" IS NOT NULL
     AND (to_jsonb(NEW) - ARRAY['cancelled_at', 'cancelled_by_account_id', 'cancel_reason'])
       = (to_jsonb(OLD) - ARRAY['cancelled_at', 'cancelled_by_account_id', 'cancel_reason']) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'promotions.promotion_coupon_grants: change not allowed'
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "promotion_coupon_grants_guard" BEFORE INSERT OR UPDATE ON "promotions"."promotion_coupon_grants"
  FOR EACH ROW EXECUTE FUNCTION "promotions"."guard_coupon_grant"();

GRANT SELECT, INSERT, UPDATE ("cancelled_at", "cancelled_by_account_id", "cancel_reason") ON TABLE "promotions"."promotion_coupon_grants" TO "mondapac_app";
