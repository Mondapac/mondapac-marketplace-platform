-- The texts that the deleted Offers of a purged seller still hold (sellers design 8.4; data design catalog
-- 3.14, 10.1). One mark table; the append-only guard of offer_history becomes "deleted only for a marked
-- seller", for every role as before; one DELETE grant. No row is changed. Every lock is held to the end:
-- SHARE ROW EXCLUSIVE for a trigger (CREATE OR REPLACE, so reads go on). A lock that waits 5 s rolls all of
-- it back.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "catalog"."purged_sellers" (
    "seller_id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "purged_at" TIMESTAMPTZ(6) NOT NULL,
    "cause_event_id" UUID NOT NULL,

    CONSTRAINT "purged_sellers_pkey" PRIMARY KEY ("seller_id")
);

-- Hand-written from here.
ALTER TABLE "catalog"."purged_sellers"
  ADD CONSTRAINT "purged_sellers_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "purged_sellers_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

-- The mark lets the history of the seller's Offers be deleted, so it is refused while the seller has
-- anything but discarded drafts: a product of another status, or an Offer that is not deleted, was ever
-- submitted or published, or stands on a platform product. It first waits for every new Offer of the seller
-- that has not committed yet (the lock below), so it sees them. Every role.
CREATE FUNCTION "catalog"."purged_sellers_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'catalog.purged_sellers/' || NEW."seller_id"::text, 0));
  IF EXISTS (
       SELECT 1 FROM "catalog"."products" p
        WHERE p."market_id" = NEW."market_id" AND p."owner_seller_id" = NEW."seller_id"
          AND p."status" <> 'discarded')
     OR EXISTS (
       SELECT 1 FROM "catalog"."offers" o
         JOIN "catalog"."products" p
           ON p."market_id" = o."market_id" AND p."id" = o."product_id"
        WHERE o."market_id" = NEW."market_id" AND o."seller_id" = NEW."seller_id"
          AND (o."status" <> 'deleted' OR o."submitted_at" IS NOT NULL
               OR o."first_published_at" IS NOT NULL OR p."scope" <> 'SELLER')) THEN
    RAISE EXCEPTION 'catalog.purged_sellers: the seller has more than discarded drafts'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "purged_sellers_only_discarded" BEFORE INSERT ON "catalog"."purged_sellers"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."purged_sellers_guard"();
CREATE TRIGGER "purged_sellers_no_update_delete" BEFORE UPDATE OR DELETE ON "catalog"."purged_sellers"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."reject_mutation"();
CREATE TRIGGER "purged_sellers_no_truncate" BEFORE TRUNCATE ON "catalog"."purged_sellers"
  FOR EACH STATEMENT EXECUTE FUNCTION "catalog"."reject_mutation"();

-- A purged seller gets no new Offer, so no new product draft either: both are written in one unit. The
-- shared lock is held to the commit: either the mark waits for this row, or this statement waits for the
-- purge and then sees the mark.
CREATE FUNCTION "catalog"."offers_never_after_purge"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(hashtextextended(
    'catalog.purged_sellers/' || NEW."seller_id"::text, 0));
  IF EXISTS (
       SELECT 1 FROM "catalog"."purged_sellers" p WHERE p."seller_id" = NEW."seller_id") THEN
    RAISE EXCEPTION 'catalog.offers: a purged seller gets no new Offer'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE TRIGGER "offers_never_after_purge" AFTER INSERT ON "catalog"."offers"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."offers_never_after_purge"();

-- The append-only guard of the history: no UPDATE, and a DELETE only for a marked seller, for every role.
CREATE FUNCTION "catalog"."offer_history_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' AND EXISTS (
       SELECT 1 FROM "catalog"."offers" o
         JOIN "catalog"."purged_sellers" p
           ON p."seller_id" = o."seller_id" AND p."market_id" = o."market_id"
        WHERE o."market_id" = OLD."market_id" AND o."id" = OLD."offer_id") THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'catalog.%: append-only, % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE OR REPLACE TRIGGER "offer_history_no_update_delete" BEFORE UPDATE OR DELETE ON "catalog"."offer_history"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."offer_history_guard"();

-- Grants (database-designer).
GRANT SELECT, INSERT ON TABLE "catalog"."purged_sellers" TO "mondapac_app";
GRANT DELETE ON TABLE "catalog"."offer_history" TO "mondapac_app";
