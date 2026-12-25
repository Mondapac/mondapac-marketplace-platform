-- Marketing phase 1, PR 1.4: the apology coupon.
--
-- promotion_apologies says for which order, why and by whom a customer was given an apology coupon,
-- and holds the requests that are above a limit until a second admin decides them. The coupon
-- itself is a row of promotion_coupon_grants like any other; who may see the note, and what one
-- order and one admin may be given, is the use case's work, under the locks below.
-- promotion_apology_locks holds nothing but those locks: one row per order and one per admin and month.
-- New tables, and one unique index on promotion_coupon_grants (the foreign key's target and the order
-- of the admin list): coupons can be given only since the version before this one, so the table
-- is small and the index is not built CONCURRENTLY.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "promotions"."promotion_apologies" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "promotion_id" UUID NOT NULL,
    "customer_account_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "ends_at" TIMESTAMPTZ(6),
    "issue_key" TEXT NOT NULL,
    "local_month" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "over_limit" TEXT,
    "requested_by_account_id" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL,
    "decided_by_account_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "decline_reason" TEXT,
    "coupon_id" UUID,

    CONSTRAINT "promotion_apologies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotions"."promotion_apology_locks" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "lock_key" TEXT NOT NULL,
    "locked_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "promotion_apology_locks_pkey" PRIMARY KEY ("market_id","lock_key")
);

-- CreateIndex
CREATE INDEX "promotion_apologies_market_id_order_id_idx" ON "promotions"."promotion_apologies"("market_id", "order_id");

-- CreateIndex
CREATE INDEX "promotion_apologies_market_id_requested_by_account_id_local_idx" ON "promotions"."promotion_apologies"("market_id", "requested_by_account_id", "local_month");

-- CreateIndex
CREATE INDEX "promotion_apologies_market_id_customer_account_id_idx" ON "promotions"."promotion_apologies"("market_id", "customer_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "promotion_apologies_market_id_issue_key_key" ON "promotions"."promotion_apologies"("market_id", "issue_key");

-- CreateIndex
CREATE UNIQUE INDEX "promotion_apologies_market_id_coupon_id_key" ON "promotions"."promotion_apologies"("market_id", "coupon_id");

-- CreateIndex
CREATE UNIQUE INDEX "promotion_coupon_grants_market_id_id_key" ON "promotions"."promotion_coupon_grants"("market_id", "id");

-- AddForeignKey
ALTER TABLE "promotions"."promotion_apologies" ADD CONSTRAINT "promotion_apologies_market_id_promotion_id_fkey" FOREIGN KEY ("market_id", "promotion_id") REFERENCES "promotions"."promotions"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotions"."promotion_apologies" ADD CONSTRAINT "promotion_apologies_market_id_coupon_id_fkey" FOREIGN KEY ("market_id", "coupon_id") REFERENCES "promotions"."promotion_coupon_grants"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-written from here.
-- The requests that wait, the longest wait first.
CREATE INDEX "promotion_apologies_pending_idx" ON "promotions"."promotion_apologies" ("market_id", "requested_at", "id")
  WHERE "status" = 'PENDING';

ALTER TABLE "promotions"."promotion_apologies"
  ADD CONSTRAINT "promotion_apologies_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "promotion_apologies_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "promotion_apologies_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "promotion_apologies_amount_check" CHECK ("amount_minor" >= 1),
  ADD CONSTRAINT "promotion_apologies_reason_check" CHECK ("reason" IN ('LATE_DELIVERY', 'MISSING_ITEM', 'WRONG_ITEM', 'POOR_QUALITY', 'SERVICE_PROBLEM', 'OTHER')),
  ADD CONSTRAINT "promotion_apologies_note_check" CHECK ("note" IS NULL OR char_length("note") BETWEEN 1 AND 500),
  ADD CONSTRAINT "promotion_apologies_ends_at_check" CHECK ("ends_at" IS NULL OR "ends_at" > "requested_at"),
  ADD CONSTRAINT "promotion_apologies_issue_key_check" CHECK ("issue_key" ~ '^[A-Za-z0-9:_-]{8,100}$'),
  ADD CONSTRAINT "promotion_apologies_local_month_check" CHECK ("local_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  ADD CONSTRAINT "promotion_apologies_status_check" CHECK ("status" IN ('GIVEN', 'PENDING', 'APPROVED', 'DECLINED', 'CLOSED')),
  ADD CONSTRAINT "promotion_apologies_over_limit_check" CHECK (
    ("status" = 'GIVEN') = ("over_limit" IS NULL)
    AND ("over_limit" IS NULL OR "over_limit" IN ('ORDER', 'MONTH'))),
  ADD CONSTRAINT "promotion_apologies_coupon_check" CHECK (("status" IN ('GIVEN', 'APPROVED')) = ("coupon_id" IS NOT NULL)),
  ADD CONSTRAINT "promotion_apologies_decided_at_check" CHECK (
    ("status" IN ('APPROVED', 'DECLINED', 'CLOSED')) = ("decided_at" IS NOT NULL)
    AND ("decided_at" IS NULL OR "decided_at" >= "requested_at")),
  ADD CONSTRAINT "promotion_apologies_decided_by_check" CHECK (("status" IN ('APPROVED', 'DECLINED')) = ("decided_by_account_id" IS NOT NULL)),
  -- The admin who asked never decides.
  ADD CONSTRAINT "promotion_apologies_two_people_check" CHECK ("decided_by_account_id" IS NULL OR "decided_by_account_id" <> "requested_by_account_id"),
  ADD CONSTRAINT "promotion_apologies_decline_reason_check" CHECK (
    ("status" = 'DECLINED') = ("decline_reason" IS NOT NULL)
    AND ("decline_reason" IS NULL OR "decline_reason" IN ('NOT_JUSTIFIED', 'AMOUNT_TOO_HIGH', 'DUPLICATE', 'WRONG_ORDER', 'OTHER')));

ALTER TABLE "promotions"."promotion_apology_locks"
  ADD CONSTRAINT "promotion_apology_locks_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "promotion_apology_locks_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "promotion_apology_locks_lock_key_check" CHECK ("lock_key" ~ '^(order:[0-9a-f-]{36}|month:[0-9a-f-]{36}:[0-9]{4}-[0-9]{2})$');

-- For every role: nothing is deleted; an apology is born given or waiting, is decided once, and its
-- note can only be blanked. An update that changes nothing (the row lock) is let through. The coupon
-- it names is an APOLOGY coupon of the same customer, order, promotion and amount.
CREATE TRIGGER "promotion_apologies_no_delete" BEFORE DELETE ON "promotions"."promotion_apologies"
  FOR EACH ROW EXECUTE FUNCTION "promotions"."reject_mutation"();
CREATE TRIGGER "promotion_apologies_no_truncate" BEFORE TRUNCATE ON "promotions"."promotion_apologies"
  FOR EACH STATEMENT EXECUTE FUNCTION "promotions"."reject_mutation"();
CREATE FUNCTION "promotions"."guard_apology"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" NOT IN ('GIVEN', 'PENDING') THEN
      RAISE EXCEPTION 'promotions.promotion_apologies: an apology is born given or waiting'
        USING ERRCODE = 'restrict_violation';
    END IF;
  ELSE
    IF to_jsonb(NEW) = to_jsonb(OLD) THEN
      RETURN NEW;
    END IF;
    IF (to_jsonb(NEW) - ARRAY['status', 'decided_by_account_id', 'decided_at', 'decline_reason', 'coupon_id', 'note'])
       <> (to_jsonb(OLD) - ARRAY['status', 'decided_by_account_id', 'decided_at', 'decline_reason', 'coupon_id', 'note'])
       OR (NEW."note" IS DISTINCT FROM OLD."note" AND NEW."note" IS NOT NULL) THEN
      RAISE EXCEPTION 'promotions.promotion_apologies: only the decision may change'
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF (to_jsonb(NEW) - 'note') <> (to_jsonb(OLD) - 'note')
       AND (OLD."status" <> 'PENDING' OR NEW."status" NOT IN ('APPROVED', 'DECLINED', 'CLOSED')) THEN
      RAISE EXCEPTION 'promotions.promotion_apologies: only a waiting apology is decided, once'
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF NEW."coupon_id" IS NOT NULL
     AND (TG_OP = 'INSERT' OR OLD."coupon_id" IS NULL)
     AND NOT EXISTS (
       SELECT 1 FROM "promotions"."promotion_coupon_grants" g
         JOIN "promotions"."promotion_batch_codes" c
           ON c."market_id" = g."market_id" AND c."code_hash" = g."code_hash"
        WHERE g."market_id" = NEW."market_id" AND g."id" = NEW."coupon_id"
          AND g."source" = 'APOLOGY' AND g."source_ref" = NEW."order_id"::text
          AND g."customer_account_id" = NEW."customer_account_id"
          AND g."amount_minor" = NEW."amount_minor"
          AND g."granted_by_account_id" = NEW."requested_by_account_id"
          AND c."promotion_id" = NEW."promotion_id" AND c."max_uses" = 1) THEN
    RAISE EXCEPTION 'promotions.promotion_apologies: the coupon is not this apology''s'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "promotion_apologies_guard" BEFORE INSERT OR UPDATE ON "promotions"."promotion_apologies"
  FOR EACH ROW EXECUTE FUNCTION "promotions"."guard_apology"();

CREATE TRIGGER "promotion_apology_locks_no_delete" BEFORE DELETE ON "promotions"."promotion_apology_locks"
  FOR EACH ROW EXECUTE FUNCTION "promotions"."reject_mutation"();
CREATE TRIGGER "promotion_apology_locks_no_truncate" BEFORE TRUNCATE ON "promotions"."promotion_apology_locks"
  FOR EACH STATEMENT EXECUTE FUNCTION "promotions"."reject_mutation"();

GRANT SELECT, INSERT, UPDATE ("status", "note", "decided_by_account_id", "decided_at", "decline_reason", "coupon_id") ON TABLE "promotions"."promotion_apologies" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("locked_at") ON TABLE "promotions"."promotion_apology_locks" TO "mondapac_app";
