-- The limits of the admin's gift coupon.
--
-- promotion_gift_coupons says what each gift is worth at most, who gave it and who allowed it, and
-- holds the gifts above a limit until a second admin decides them. The coupon itself is a row of
-- promotion_coupon_grants like any other. The limits are counted under the rows of
-- promotion_apology_locks, which now has one per customer and month as well: an admin's month is one
-- sum of gifts and apologies.
-- promotion_coupon_grants.cap_minor: the most one use takes off, fixed when the coupon is given, so a
-- later edit of the promotion cannot raise it. Null for every coupon given before.
-- One new table, one nullable column without a default, one CHECK replaced by a wider one. Deploy with
-- all API and worker nodes: a node of the version before gives gifts without limits and ignores cap_minor.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- In the order in which giving a coupon takes them, so that the two never wait for each other.
LOCK TABLE "promotions"."promotion_apology_locks" IN ACCESS EXCLUSIVE MODE;
LOCK TABLE "promotions"."promotions" IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE "promotions"."promotion_coupon_grants" IN ACCESS EXCLUSIVE MODE;

-- AlterTable
ALTER TABLE "promotions"."promotion_coupon_grants" ADD COLUMN     "cap_minor" BIGINT;

-- CreateTable
CREATE TABLE "promotions"."promotion_gift_coupons" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "promotion_id" UUID NOT NULL,
    "customer_account_id" UUID NOT NULL,
    "amount_minor" BIGINT,
    "cap_minor" BIGINT,
    "max_uses" INTEGER NOT NULL,
    "value_minor" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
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

    CONSTRAINT "promotion_gift_coupons_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "promotion_gift_coupons_market_id_customer_account_id_local__idx" ON "promotions"."promotion_gift_coupons"("market_id", "customer_account_id", "local_month");

-- CreateIndex
CREATE INDEX "promotion_gift_coupons_market_id_requested_by_account_id_lo_idx" ON "promotions"."promotion_gift_coupons"("market_id", "requested_by_account_id", "local_month");

-- CreateIndex
CREATE UNIQUE INDEX "promotion_gift_coupons_market_id_issue_key_key" ON "promotions"."promotion_gift_coupons"("market_id", "issue_key");

-- CreateIndex
CREATE UNIQUE INDEX "promotion_gift_coupons_market_id_coupon_id_key" ON "promotions"."promotion_gift_coupons"("market_id", "coupon_id");

-- AddForeignKey
ALTER TABLE "promotions"."promotion_gift_coupons" ADD CONSTRAINT "promotion_gift_coupons_market_id_promotion_id_fkey" FOREIGN KEY ("market_id", "promotion_id") REFERENCES "promotions"."promotions"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "promotions"."promotion_gift_coupons" ADD CONSTRAINT "promotion_gift_coupons_market_id_coupon_id_fkey" FOREIGN KEY ("market_id", "coupon_id") REFERENCES "promotions"."promotion_coupon_grants"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written from here.
-- The gifts that wait, the longest wait first.
CREATE INDEX "promotion_gift_coupons_pending_idx" ON "promotions"."promotion_gift_coupons" ("market_id", "requested_at", "id")
  WHERE "status" = 'PENDING';

ALTER TABLE "promotions"."promotion_coupon_grants"
  ADD CONSTRAINT "promotion_coupon_grants_cap_check" CHECK ("cap_minor" IS NULL OR ("cap_minor" >= 1 AND "amount_minor" IS NULL));

ALTER TABLE "promotions"."promotion_apology_locks"
  DROP CONSTRAINT "promotion_apology_locks_lock_key_check",
  ADD CONSTRAINT "promotion_apology_locks_lock_key_check" CHECK ("lock_key" ~ '^(order:[0-9a-f-]{36}|(month|customer):[0-9a-f-]{36}:[0-9]{4}-[0-9]{2})$');

ALTER TABLE "promotions"."promotion_gift_coupons"
  ADD CONSTRAINT "promotion_gift_coupons_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "promotion_gift_coupons_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "promotion_gift_coupons_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  -- What one use takes off (amount) or takes off at most (cap): exactly one, and the value is every use of it.
  ADD CONSTRAINT "promotion_gift_coupons_worth_check" CHECK (
    ("amount_minor" IS NULL) <> ("cap_minor" IS NULL)
    AND COALESCE("amount_minor", "cap_minor") >= 1
    AND "max_uses" BETWEEN 1 AND 1000
    AND "value_minor" = COALESCE("amount_minor", "cap_minor") * "max_uses"),
  ADD CONSTRAINT "promotion_gift_coupons_note_check" CHECK ("note" IS NULL OR char_length("note") BETWEEN 1 AND 500),
  ADD CONSTRAINT "promotion_gift_coupons_ends_at_check" CHECK ("ends_at" IS NULL OR "ends_at" > "requested_at"),
  ADD CONSTRAINT "promotion_gift_coupons_issue_key_check" CHECK ("issue_key" ~ '^[A-Za-z0-9:_-]{8,100}$'),
  ADD CONSTRAINT "promotion_gift_coupons_local_month_check" CHECK ("local_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  ADD CONSTRAINT "promotion_gift_coupons_status_check" CHECK ("status" IN ('GIVEN', 'PENDING', 'APPROVED', 'DECLINED', 'CLOSED')),
  ADD CONSTRAINT "promotion_gift_coupons_over_limit_check" CHECK (
    ("status" = 'GIVEN') = ("over_limit" IS NULL)
    AND ("over_limit" IS NULL OR "over_limit" IN ('CUSTOMER', 'MONTH'))),
  -- Whoever decides knows what it is for. An account deletion closes what waits and blanks the note.
  ADD CONSTRAINT "promotion_gift_coupons_pending_note_check" CHECK ("status" <> 'PENDING' OR "note" IS NOT NULL),
  ADD CONSTRAINT "promotion_gift_coupons_coupon_check" CHECK (("status" IN ('GIVEN', 'APPROVED')) = ("coupon_id" IS NOT NULL)),
  ADD CONSTRAINT "promotion_gift_coupons_decided_at_check" CHECK (
    ("status" IN ('APPROVED', 'DECLINED', 'CLOSED')) = ("decided_at" IS NOT NULL)
    AND ("decided_at" IS NULL OR "decided_at" >= "requested_at")),
  ADD CONSTRAINT "promotion_gift_coupons_decided_by_check" CHECK (("status" IN ('APPROVED', 'DECLINED')) = ("decided_by_account_id" IS NOT NULL)),
  -- The admin who asked never decides.
  ADD CONSTRAINT "promotion_gift_coupons_two_people_check" CHECK ("decided_by_account_id" IS NULL OR "decided_by_account_id" <> "requested_by_account_id"),
  ADD CONSTRAINT "promotion_gift_coupons_decline_reason_check" CHECK (
    ("status" = 'DECLINED') = ("decline_reason" IS NOT NULL)
    AND ("decline_reason" IS NULL OR "decline_reason" IN ('NOT_JUSTIFIED', 'AMOUNT_TOO_HIGH', 'DUPLICATE', 'WRONG_CUSTOMER', 'OTHER')));

-- For every role: nothing is deleted; a gift is born given or waiting, is decided once, and its note
-- can only be blanked. An update that changes nothing (the row lock) is let through. The coupon it
-- names is a GIFT coupon made for this very gift, worth the same.
CREATE TRIGGER "promotion_gift_coupons_no_delete" BEFORE DELETE ON "promotions"."promotion_gift_coupons"
  FOR EACH ROW EXECUTE FUNCTION "promotions"."reject_mutation"();
CREATE TRIGGER "promotion_gift_coupons_no_truncate" BEFORE TRUNCATE ON "promotions"."promotion_gift_coupons"
  FOR EACH STATEMENT EXECUTE FUNCTION "promotions"."reject_mutation"();
CREATE FUNCTION "promotions"."guard_gift_coupon"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" NOT IN ('GIVEN', 'PENDING') THEN
      RAISE EXCEPTION 'promotions.promotion_gift_coupons: a gift is born given or waiting'
        USING ERRCODE = 'restrict_violation';
    END IF;
  ELSE
    IF to_jsonb(NEW) = to_jsonb(OLD) THEN
      RETURN NEW;
    END IF;
    IF (to_jsonb(NEW) - ARRAY['status', 'decided_by_account_id', 'decided_at', 'decline_reason', 'coupon_id', 'note'])
       <> (to_jsonb(OLD) - ARRAY['status', 'decided_by_account_id', 'decided_at', 'decline_reason', 'coupon_id', 'note'])
       OR (NEW."note" IS DISTINCT FROM OLD."note" AND NEW."note" IS NOT NULL) THEN
      RAISE EXCEPTION 'promotions.promotion_gift_coupons: only the decision may change'
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF (to_jsonb(NEW) - 'note') <> (to_jsonb(OLD) - 'note')
       AND (OLD."status" <> 'PENDING' OR NEW."status" NOT IN ('APPROVED', 'DECLINED', 'CLOSED')) THEN
      RAISE EXCEPTION 'promotions.promotion_gift_coupons: only a waiting gift is decided, once'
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
          AND g."source" = 'GIFT' AND g."issue_key" = 'gift:' || NEW."id"::text
          AND g."customer_account_id" = NEW."customer_account_id"
          AND g."amount_minor" IS NOT DISTINCT FROM NEW."amount_minor"
          AND g."cap_minor" IS NOT DISTINCT FROM NEW."cap_minor"
          AND g."granted_by_account_id" = NEW."requested_by_account_id"
          AND c."promotion_id" = NEW."promotion_id" AND c."max_uses" = NEW."max_uses") THEN
    RAISE EXCEPTION 'promotions.promotion_gift_coupons: the coupon is not this gift''s'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "promotion_gift_coupons_guard" BEFORE INSERT OR UPDATE ON "promotions"."promotion_gift_coupons"
  FOR EACH ROW EXECUTE FUNCTION "promotions"."guard_gift_coupon"();

GRANT SELECT, INSERT, UPDATE ("status", "note", "decided_by_account_id", "decided_at", "decline_reason", "coupon_id") ON TABLE "promotions"."promotion_gift_coupons" TO "mondapac_app";
