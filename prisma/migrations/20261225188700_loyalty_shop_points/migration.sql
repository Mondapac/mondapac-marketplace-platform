-- Marketing plan PR 6.8 (ADR-0076): extra points a shop gives on its own goods and pays for. Additive:
-- the program and the shops' points are off, so every table it touches is empty or nearly so, and the
-- running version neither reads nor writes what is new.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "loyalty"."shop_prices" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "price_per_100_minor" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "set_at" TIMESTAMPTZ(6) NOT NULL,
    "set_by_account_id" UUID NOT NULL,

    CONSTRAINT "shop_prices_pkey" PRIMARY KEY ("market_id","version")
);

-- CreateTable
CREATE TABLE "loyalty"."shop_terms" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "per_major" INTEGER NOT NULL,
    "product_ids" UUID[],
    "price_per_100_minor" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "set_at" TIMESTAMPTZ(6) NOT NULL,
    "set_by_account_id" UUID NOT NULL,

    CONSTRAINT "shop_terms_pkey" PRIMARY KEY ("market_id","seller_id","version")
);

-- CreateTable
CREATE TABLE "loyalty"."shop_points" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_order_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "terms_version" INTEGER NOT NULL,
    "offer_ids" UUID[],
    "goods_minor" BIGINT NOT NULL,
    "given" BIGINT NOT NULL,
    "reversed" BIGINT NOT NULL,
    "state" TEXT NOT NULL,
    "price_per_100_minor" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "tax_rate_bps" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "settled_at" TIMESTAMPTZ(6),

    CONSTRAINT "shop_points_pkey" PRIMARY KEY ("market_id","seller_order_id")
);

-- CreateTable
CREATE TABLE "loyalty"."shop_charges" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_order_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "points" BIGINT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "posted_at" TIMESTAMPTZ(6),

    CONSTRAINT "shop_charges_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateIndex
CREATE INDEX "shop_points_market_id_account_id_idx" ON "loyalty"."shop_points"("market_id", "account_id");

-- CreateIndex
CREATE UNIQUE INDEX "shop_points_market_id_seller_order_id_account_id_key" ON "loyalty"."shop_points"("market_id", "seller_order_id", "account_id");

-- CreateIndex
CREATE INDEX "shop_charges_market_id_seller_order_id_idx" ON "loyalty"."shop_charges"("market_id", "seller_order_id");

-- AddForeignKey
ALTER TABLE "loyalty"."shop_points" ADD CONSTRAINT "shop_points_market_id_account_id_fkey" FOREIGN KEY ("market_id", "account_id") REFERENCES "loyalty"."accounts"("market_id", "account_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "loyalty"."shop_points" ADD CONSTRAINT "shop_points_market_id_seller_order_id_account_id_fkey" FOREIGN KEY ("market_id", "seller_order_id", "account_id") REFERENCES "loyalty"."order_points"("market_id", "seller_order_id", "account_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "loyalty"."shop_points" ADD CONSTRAINT "shop_points_market_id_seller_id_terms_version_fkey" FOREIGN KEY ("market_id", "seller_id", "terms_version") REFERENCES "loyalty"."shop_terms"("market_id", "seller_id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "loyalty"."shop_charges" ADD CONSTRAINT "shop_charges_market_id_seller_order_id_fkey" FOREIGN KEY ("market_id", "seller_order_id") REFERENCES "loyalty"."shop_points"("market_id", "seller_order_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: a part of an order is charged once; and what the ledger of the shop still has to get.
CREATE UNIQUE INDEX "shop_charges_charge_key"
  ON "loyalty"."shop_charges" ("market_id", "seller_order_id") WHERE "kind" = 'CHARGE';
CREATE INDEX "shop_charges_open_idx"
  ON "loyalty"."shop_charges" ("market_id", "id") WHERE "posted_at" IS NULL;

-- Hand-written: scope, shape and state checks. The limits are far above what a Market configures.
ALTER TABLE "loyalty"."shop_prices"
  ADD CONSTRAINT "shop_prices_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "shop_prices_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "shop_prices_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "shop_prices_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "shop_prices_price_check" CHECK ("price_per_100_minor" BETWEEN 1 AND 10000);

ALTER TABLE "loyalty"."shop_terms"
  ADD CONSTRAINT "shop_terms_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "shop_terms_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "shop_terms_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "shop_terms_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "shop_terms_per_major_check" CHECK ("per_major" BETWEEN 0 AND 100),
  ADD CONSTRAINT "shop_terms_price_check" CHECK ("price_per_100_minor" BETWEEN 1 AND 10000),
  ADD CONSTRAINT "shop_terms_products_check" CHECK (
    "product_ids" IS NOT NULL AND cardinality("product_ids") <= 50
    AND array_position("product_ids", NULL) IS NULL);

ALTER TABLE "loyalty"."shop_points"
  ADD CONSTRAINT "shop_points_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "shop_points_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "shop_points_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "shop_points_offers_check" CHECK (
    "offer_ids" IS NOT NULL AND array_position("offer_ids", NULL) IS NULL),
  ADD CONSTRAINT "shop_points_goods_check" CHECK ("goods_minor" > 0),
  ADD CONSTRAINT "shop_points_given_check" CHECK ("given" > 0),
  ADD CONSTRAINT "shop_points_reversed_check" CHECK ("reversed" BETWEEN 0 AND "given"),
  ADD CONSTRAINT "shop_points_price_check" CHECK ("price_per_100_minor" BETWEEN 1 AND 10000),
  ADD CONSTRAINT "shop_points_tax_check" CHECK ("tax_rate_bps" BETWEEN 0 AND 5000),
  ADD CONSTRAINT "shop_points_state_check" CHECK (
    ("state" = 'WAITING' AND "settled_at" IS NULL)
    OR ("state" IN ('FINAL', 'ENDED') AND "settled_at" IS NOT NULL));

ALTER TABLE "loyalty"."shop_charges"
  ADD CONSTRAINT "shop_charges_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "shop_charges_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "shop_charges_kind_check" CHECK ("kind" IN ('CHARGE', 'RETURN')),
  ADD CONSTRAINT "shop_charges_points_check" CHECK ("points" > 0),
  ADD CONSTRAINT "shop_charges_amount_check" CHECK ("amount_minor" > 0);

-- Hand-written: SHOP entries are the extra points of a part. Their source is the part, whose own points
-- are SELLER_ORDER entries; `seller_order_id` stays empty, so the check of the part leaves them out.
ALTER TABLE "loyalty"."point_entries"
  DROP CONSTRAINT "point_entries_source_check",
  ADD CONSTRAINT "point_entries_source_check" CHECK (
    ("source_kind" = 'SELLER_ORDER' AND "kind" IN ('PENDING', 'FINAL', 'REVERSAL')
      AND "seller_order_id" IS NOT NULL AND "source_id" = "seller_order_id"
      AND "order_id" IS NOT NULL AND "program_version" IS NOT NULL AND "rate" IS NOT NULL
      AND ("plan_id" IS NULL) = ("plan_key" IS NULL)
      AND (("kind" = 'REVERSAL') = ("source_step" > 0)) AND "source_step" >= 0
      AND "redemption_id" IS NULL AND "award_id" IS NULL AND "correction_id" IS NULL)
    OR ("seller_order_id" IS NULL AND "order_id" IS NULL AND "program_version" IS NULL
      AND "plan_id" IS NULL AND "plan_key" IS NULL AND "rate" IS NULL
      AND (("source_kind" = 'REDEMPTION' AND "kind" = 'SPEND'
          AND "redemption_id" IS NOT NULL AND "source_id" = "redemption_id"
          AND "award_id" IS NULL AND "correction_id" IS NULL
          AND (("source_step" = 0 AND "available_delta" < 0)
            OR ("source_step" = 1 AND "available_delta" > 0)))
        OR ("source_kind" = 'ACTIVITY' AND "kind" IN ('PENDING', 'FINAL', 'REVERSAL')
          AND "award_id" IS NOT NULL AND "source_id" = "award_id"
          AND "redemption_id" IS NULL AND "correction_id" IS NULL
          AND "source_step" = (CASE WHEN "kind" = 'REVERSAL'
            THEN - ("pending_delta" + "available_delta") ELSE 0 END))
        OR ("source_kind" = 'CORRECTION' AND "kind" = 'CORRECTION'
          AND "correction_id" IS NOT NULL AND "source_id" = "correction_id" AND "source_step" = 0
          AND "redemption_id" IS NULL AND "award_id" IS NULL)
        OR ("source_kind" = 'SHOP' AND "kind" IN ('PENDING', 'FINAL', 'REVERSAL')
          AND (("kind" = 'REVERSAL') = ("source_step" > 0)) AND "source_step" >= 0
          AND "redemption_id" IS NULL AND "award_id" IS NULL AND "correction_id" IS NULL)
        OR ("source_kind" = 'INVITE' AND "kind" IN ('PENDING', 'FINAL') AND "source_step" IN (0, 1)
          AND "redemption_id" IS NULL AND "award_id" IS NULL AND "correction_id" IS NULL)
        OR ("source_kind" = 'ACCOUNT' AND "kind" = 'EXPIRY'
          AND "source_id" = "account_id" AND "source_step" = "seq"
          AND "redemption_id" IS NULL AND "award_id" IS NULL AND "correction_id" IS NULL))));

-- Hand-written: what is never changed or removed, whoever asks.
CREATE TRIGGER "shop_prices_no_change" BEFORE UPDATE OR DELETE ON "loyalty"."shop_prices"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "shop_prices_no_truncate" BEFORE TRUNCATE ON "loyalty"."shop_prices"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "shop_terms_no_change" BEFORE UPDATE OR DELETE ON "loyalty"."shop_terms"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "shop_terms_no_truncate" BEFORE TRUNCATE ON "loyalty"."shop_terms"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "shop_points_no_delete" BEFORE DELETE ON "loyalty"."shop_points"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "shop_points_no_truncate" BEFORE TRUNCATE ON "loyalty"."shop_points"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "shop_charges_no_delete" BEFORE DELETE ON "loyalty"."shop_charges"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."reject_mutation"();
CREATE TRIGGER "shop_charges_no_truncate" BEFORE TRUNCATE ON "loyalty"."shop_charges"
  FOR EACH STATEMENT EXECUTE FUNCTION "loyalty"."reject_mutation"();

-- Hand-written: the points wait, then are final or ended, once; what was taken back never returns. A
-- charge is only marked as posted, once.
CREATE FUNCTION "loyalty"."guard_shop_points_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW."reversed" < OLD."reversed"
     OR (OLD."state" = 'ENDED' AND NEW IS DISTINCT FROM OLD)
     OR (OLD."state" = 'FINAL' AND NEW."state" <> 'FINAL')
     OR (NEW."market_id", NEW."tenant_id", NEW."seller_order_id", NEW."order_id", NEW."account_id",
         NEW."seller_id", NEW."terms_version", NEW."offer_ids", NEW."goods_minor", NEW."given",
         NEW."price_per_100_minor", NEW."currency", NEW."tax_rate_bps", NEW."created_at")
       IS DISTINCT FROM
        (OLD."market_id", OLD."tenant_id", OLD."seller_order_id", OLD."order_id", OLD."account_id",
         OLD."seller_id", OLD."terms_version", OLD."offer_ids", OLD."goods_minor", OLD."given",
         OLD."price_per_100_minor", OLD."currency", OLD."tax_rate_bps", OLD."created_at") THEN
    RAISE EXCEPTION 'loyalty.shop_points: this change is not allowed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "shop_points_guard" BEFORE UPDATE ON "loyalty"."shop_points"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."guard_shop_points_update"();

CREATE FUNCTION "loyalty"."guard_shop_charge_update"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD."posted_at" IS NOT NULL OR NEW."posted_at" IS NULL
     OR (NEW."id", NEW."market_id", NEW."tenant_id", NEW."seller_order_id", NEW."kind", NEW."points",
         NEW."amount_minor", NEW."created_at")
       IS DISTINCT FROM
        (OLD."id", OLD."market_id", OLD."tenant_id", OLD."seller_order_id", OLD."kind", OLD."points",
         OLD."amount_minor", OLD."created_at") THEN
    RAISE EXCEPTION 'loyalty.shop_charges: this change is not allowed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "shop_charges_guard" BEFORE UPDATE ON "loyalty"."shop_charges"
  FOR EACH ROW EXECUTE FUNCTION "loyalty"."guard_shop_charge_update"();

-- Hand-written, at commit: a shop's points say the same as their own entries (a handful each), and what
-- the shop was charged is the price of the points that are final and were not taken back, rounded half up.
CREATE FUNCTION "loyalty"."check_shop_points"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  this_part uuid;
  shop record;
  total record;
  charged bigint;
  closed boolean;
BEGIN
  IF TG_TABLE_NAME = 'point_entries' THEN
    IF NEW."source_kind" <> 'SHOP' THEN RETURN NULL; END IF;
    this_part := NEW."source_id";
  ELSE
    this_part := NEW."seller_order_id";
  END IF;
  SELECT * INTO shop FROM "loyalty"."shop_points"
   WHERE "market_id" = NEW."market_id" AND "seller_order_id" = this_part;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'loyalty.shop_points: an entry without points of a shop'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT COALESCE(SUM("pending_delta") FILTER (WHERE "kind" = 'PENDING'), 0) AS given,
         - COALESCE(SUM("pending_delta" + "available_delta") FILTER (WHERE "kind" = 'REVERSAL'), 0) AS reversed,
         COALESCE(MAX("source_step"), 0) AS last_step,
         COUNT(*) FILTER (WHERE "kind" = 'FINAL') AS finals,
         COALESCE(SUM("pending_delta"), 0) AS still_pending,
         COALESCE(BOOL_AND("account_id" = shop."account_id"), TRUE) AS own
    INTO total
    FROM "loyalty"."point_entries"
   WHERE "market_id" = NEW."market_id" AND "source_kind" = 'SHOP' AND "source_id" = this_part;
  SELECT COALESCE(SUM(CASE "kind" WHEN 'CHARGE' THEN "amount_minor" ELSE - "amount_minor" END), 0)
    INTO charged
    FROM "loyalty"."shop_charges"
   WHERE "market_id" = NEW."market_id" AND "seller_order_id" = this_part;
  SELECT "closed_at" IS NOT NULL INTO closed FROM "loyalty"."accounts"
   WHERE "market_id" = shop."market_id" AND "account_id" = shop."account_id";
  IF NOT total.own OR total.given <> shop."given" OR total.reversed <> shop."reversed"
     OR total.last_step <> shop."reversed"
     OR charged <> (CASE shop."state" WHEN 'FINAL'
       THEN ((shop."given" - shop."reversed") * shop."price_per_100_minor" + 50) / 100 ELSE 0 END)
     OR (shop."state" = 'WAITING' AND (total.finals <> 0 OR total.still_pending <= 0
       OR total.still_pending <> shop."given" - shop."reversed" OR closed))
     OR (shop."state" = 'FINAL' AND (total.finals <> 1 OR total.still_pending <> 0))
     -- Ended: all of it was taken back, or the buyer's account was closed.
     OR (shop."state" = 'ENDED' AND (total.finals <> 0 OR (total.still_pending <> 0 AND NOT closed))) THEN
    RAISE EXCEPTION 'loyalty.shop_points: the points do not match their entries or charges'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER "shop_points_entries" AFTER INSERT OR UPDATE ON "loyalty"."shop_points"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "loyalty"."check_shop_points"();
CREATE CONSTRAINT TRIGGER "shop_charges_entries" AFTER INSERT ON "loyalty"."shop_charges"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "loyalty"."check_shop_points"();
CREATE CONSTRAINT TRIGGER "point_entries_shop_points" AFTER INSERT ON "loyalty"."point_entries"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "loyalty"."check_shop_points"();

-- Hand-written: grants. Nothing is ever deleted; prices, terms and what was promised never change.
GRANT SELECT, INSERT ON TABLE "loyalty"."shop_prices" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "loyalty"."shop_terms" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("reversed", "state", "settled_at")
  ON TABLE "loyalty"."shop_points" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("posted_at") ON TABLE "loyalty"."shop_charges" TO "mondapac_app";
