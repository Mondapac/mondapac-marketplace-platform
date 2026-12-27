-- The history behind "how many days was this unit on sale at this price" (promotions' was-price rule;
-- FE-20261226-was-price-counts-off-sale-days): when a sell unit's `selling` switch was turned off or
-- on (catalog), and when it ran out of stock or came back (inventory). The Offer's own `listed` state
-- is already in catalog.offer_history.
--
-- The rows are written by triggers on the two state tables, in the unit of the change, so every
-- writer is covered from the commit of this migration on, also an API node of the previous release.
-- Only a real change of the on/off state writes a row: a changed SKU or "only 3 left" does not.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

-- CreateTable
CREATE TABLE "catalog"."offer_sell_unit_switches" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "offer_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "unit_version" INTEGER NOT NULL,
    "selling" BOOLEAN NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "offer_sell_unit_switches_pkey" PRIMARY KEY ("market_id","offer_id","variant_id","unit_version")
);

-- CreateTable
CREATE TABLE "inventory"."availability_changes" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "offer_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "signal_version" INTEGER NOT NULL,
    "available" BOOLEAN NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "availability_changes_pkey" PRIMARY KEY ("market_id","offer_id","variant_id","signal_version")
);

-- AddForeignKey
ALTER TABLE "catalog"."offer_sell_unit_switches" ADD CONSTRAINT "offer_sell_unit_switches_market_id_offer_id_variant_id_fkey" FOREIGN KEY ("market_id", "offer_id", "variant_id") REFERENCES "catalog"."offer_sell_units"("market_id", "offer_id", "variant_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "inventory"."availability_changes" ADD CONSTRAINT "availability_changes_market_id_offer_id_variant_id_fkey" FOREIGN KEY ("market_id", "offer_id", "variant_id") REFERENCES "inventory"."availability_signals"("market_id", "offer_id", "variant_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written from here on.
ALTER TABLE "catalog"."offer_sell_unit_switches"
  ADD CONSTRAINT "offer_sell_unit_switches_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "offer_sell_unit_switches_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "offer_sell_unit_switches_unit_version_check" CHECK ("unit_version" >= 1);
ALTER TABLE "inventory"."availability_changes"
  ADD CONSTRAINT "availability_changes_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "availability_changes_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "availability_changes_signal_version_check" CHECK ("signal_version" >= 1);

-- No row of offer_sell_units means selling, so only a row that starts off is a change.
CREATE FUNCTION "catalog"."offer_sell_units_log_switch"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO "catalog"."offer_sell_unit_switches"
    (market_id, tenant_id, offer_id, variant_id, unit_version, selling, changed_at)
  VALUES (NEW.market_id, NEW.tenant_id, NEW.offer_id, NEW.variant_id, NEW.version, NEW.selling, NEW.updated_at);
  RETURN NULL;
END; $$;
CREATE TRIGGER "offer_sell_units_log_switch_insert" AFTER INSERT
  ON "catalog"."offer_sell_units" FOR EACH ROW WHEN (NOT NEW."selling")
  EXECUTE FUNCTION "catalog"."offer_sell_units_log_switch"();
CREATE TRIGGER "offer_sell_units_log_switch_update" AFTER UPDATE OF "selling"
  ON "catalog"."offer_sell_units" FOR EACH ROW WHEN (NEW."selling" IS DISTINCT FROM OLD."selling")
  EXECUTE FUNCTION "catalog"."offer_sell_units_log_switch"();

-- The first signal of a unit is its first row, out of stock or not: before it there was no stock.
CREATE FUNCTION "inventory"."availability_signals_log_change"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO "inventory"."availability_changes"
    (market_id, tenant_id, offer_id, variant_id, signal_version, available, changed_at)
  VALUES (NEW.market_id, NEW.tenant_id, NEW.offer_id, NEW.variant_id, NEW.version, NEW.status <> 'out', NEW.changed_at);
  RETURN NULL;
END; $$;
CREATE TRIGGER "availability_signals_log_change_insert" AFTER INSERT
  ON "inventory"."availability_signals" FOR EACH ROW
  EXECUTE FUNCTION "inventory"."availability_signals_log_change"();
CREATE TRIGGER "availability_signals_log_change_update" AFTER UPDATE OF "status"
  ON "inventory"."availability_signals" FOR EACH ROW WHEN ((NEW."status" = 'out') IS DISTINCT FROM (OLD."status" = 'out'))
  EXECUTE FUNCTION "inventory"."availability_signals_log_change"();

-- What was before is known only in part. A unit off now is off since its last change, and was on
-- before it as far as the reader knows (no row means selling). A unit in stock now is in stock since
-- the first stock of its ledger (a stock row itself can start at 0). A unit out now is out since its
-- last change, and was in stock before it when its signal ever changed (a signal is written only on a
-- change, so an `out` one past version 1 was something else). Run-outs in between are not rebuilt: they still
-- count, as before this migration, for at most one window.
INSERT INTO "catalog"."offer_sell_unit_switches"
  (market_id, tenant_id, offer_id, variant_id, unit_version, selling, changed_at)
SELECT u.market_id, u.tenant_id, u.offer_id, u.variant_id, u.version, false, u.updated_at
  FROM "catalog"."offer_sell_units" u
 WHERE NOT u.selling;
WITH s AS (
  SELECT a.*, (SELECT min(m.occurred_at)
                 FROM "inventory"."stock_items" i
                 JOIN "inventory"."stock_movements" m
                   ON m.market_id = i.market_id AND m.stock_item_id = i.id
                WHERE i.market_id = a.market_id AND i.offer_id = a.offer_id
                  AND i.variant_id = a.variant_id AND m.resulting_on_hand > 0) AS first_stock
    FROM "inventory"."availability_signals" a)
INSERT INTO "inventory"."availability_changes"
  (market_id, tenant_id, offer_id, variant_id, signal_version, available, changed_at)
SELECT market_id, tenant_id, offer_id, variant_id, version, status <> 'out',
       CASE WHEN status = 'out' THEN changed_at ELSE LEAST(changed_at, first_stock) END
  FROM s
UNION ALL
SELECT market_id, tenant_id, offer_id, variant_id, version - 1, true, first_stock
  FROM s
 WHERE status = 'out' AND version > 1 AND first_stock < changed_at;

-- Append-only by privilege.
GRANT SELECT, INSERT ON TABLE "catalog"."offer_sell_unit_switches" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "inventory"."availability_changes" TO "mondapac_app";

COMMIT;
