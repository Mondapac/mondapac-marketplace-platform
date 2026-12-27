-- A platform promotion that can give one buyer more than the limit waits for a second admin.
--
-- promotion_approvals holds one row for each time a promotion waited: what it could give one buyer,
-- the limit it was above, who asked and who decided. The promotion itself waits as PENDING_APPROVAL,
-- which until now was for a seller's promotion only, as REJECTED was. One new table, two CHECKs replaced
-- by wider ones. Deploy with all API nodes: a node
-- of the version before puts such a promotion live at once.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- In the order in which a gift and an apology take them.
LOCK TABLE "promotions"."promotion_apology_locks" IN ACCESS EXCLUSIVE MODE;
LOCK TABLE "promotions"."promotions" IN ACCESS EXCLUSIVE MODE;

-- CreateTable
CREATE TABLE "promotions"."promotion_approvals" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "promotion_id" UUID NOT NULL,
    "worth_minor" BIGINT NOT NULL,
    "limit_minor" BIGINT NOT NULL,
    "together_minor" BIGINT NOT NULL,
    "together_limit_minor" BIGINT NOT NULL,
    "raised_budget_minor" BIGINT,
    "currency" VARCHAR(3) NOT NULL,
    "status" TEXT NOT NULL,
    "requested_by_account_id" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL,
    "decided_by_account_id" UUID,
    "decided_at" TIMESTAMPTZ(6),

    CONSTRAINT "promotion_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "promotion_approvals_market_id_promotion_id_requested_at_idx" ON "promotions"."promotion_approvals"("market_id", "promotion_id", "requested_at");

-- AddForeignKey
ALTER TABLE "promotions"."promotion_approvals" ADD CONSTRAINT "promotion_approvals_market_id_promotion_id_fkey" FOREIGN KEY ("market_id", "promotion_id") REFERENCES "promotions"."promotions"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written from here.
-- Only the promotion the platform keeps for itself never waits and is never declined.
ALTER TABLE "promotions"."promotions"
  DROP CONSTRAINT "promotions_review_status_check",
  ADD CONSTRAINT "promotions_review_status_check" CHECK (
    "status" NOT IN ('PENDING_APPROVAL', 'REJECTED') OR "system_purpose" IS NULL);

-- One more lock: what the promotions one admin made give together.
ALTER TABLE "promotions"."promotion_apology_locks"
  DROP CONSTRAINT "promotion_apology_locks_lock_key_check",
  ADD CONSTRAINT "promotion_apology_locks_lock_key_check" CHECK ("lock_key" ~ '^((order|maker):[0-9a-f-]{36}|(month|customer):[0-9a-f-]{36}:[0-9]{4}-[0-9]{2})$');

-- A promotion waits once at a time.
CREATE UNIQUE INDEX "promotion_approvals_pending_key" ON "promotions"."promotion_approvals" ("market_id", "promotion_id")
  WHERE "status" = 'PENDING';

ALTER TABLE "promotions"."promotion_approvals"
  ADD CONSTRAINT "promotion_approvals_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "promotion_approvals_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "promotion_approvals_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "promotion_approvals_worth_check" CHECK (
    "limit_minor" >= 0 AND "together_limit_minor" >= 0 AND "worth_minor" > 0
    AND "together_minor" >= "worth_minor"
    AND ("worth_minor" > "limit_minor" OR "together_minor" > "together_limit_minor")),
  ADD CONSTRAINT "promotion_approvals_raised_budget_check" CHECK ("raised_budget_minor" > 0),
  ADD CONSTRAINT "promotion_approvals_status_check" CHECK ("status" IN ('PENDING', 'APPROVED', 'DECLINED', 'REPLACED')),
  ADD CONSTRAINT "promotion_approvals_decided_at_check" CHECK (
    ("status" = 'PENDING') = ("decided_at" IS NULL)
    AND ("decided_at" IS NULL OR "decided_at" >= "requested_at")),
  ADD CONSTRAINT "promotion_approvals_decided_by_check" CHECK (("status" IN ('APPROVED', 'DECLINED')) = ("decided_by_account_id" IS NOT NULL)),
  -- The admin who asked never decides.
  ADD CONSTRAINT "promotion_approvals_two_people_check" CHECK ("decided_by_account_id" IS NULL OR "decided_by_account_id" <> "requested_by_account_id");

-- For every role: nothing is deleted; an entry is born waiting and is decided or replaced once.
CREATE TRIGGER "promotion_approvals_no_delete" BEFORE DELETE ON "promotions"."promotion_approvals"
  FOR EACH ROW EXECUTE FUNCTION "promotions"."reject_mutation"();
CREATE TRIGGER "promotion_approvals_no_truncate" BEFORE TRUNCATE ON "promotions"."promotion_approvals"
  FOR EACH STATEMENT EXECUTE FUNCTION "promotions"."reject_mutation"();
CREATE FUNCTION "promotions"."guard_promotion_approval"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'PENDING' THEN
      RAISE EXCEPTION 'promotions.promotion_approvals: an entry is born waiting'
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF to_jsonb(NEW) = to_jsonb(OLD) THEN
    RETURN NEW;
  END IF;
  IF OLD."status" <> 'PENDING'
     OR (to_jsonb(NEW) - ARRAY['status', 'decided_by_account_id', 'decided_at'])
        <> (to_jsonb(OLD) - ARRAY['status', 'decided_by_account_id', 'decided_at']) THEN
    RAISE EXCEPTION 'promotions.promotion_approvals: only the decision may change, once'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "promotion_approvals_guard" BEFORE INSERT OR UPDATE ON "promotions"."promotion_approvals"
  FOR EACH ROW EXECUTE FUNCTION "promotions"."guard_promotion_approval"();

GRANT SELECT, INSERT, UPDATE ("status", "decided_by_account_id", "decided_at") ON TABLE "promotions"."promotion_approvals" TO "mondapac_app";
