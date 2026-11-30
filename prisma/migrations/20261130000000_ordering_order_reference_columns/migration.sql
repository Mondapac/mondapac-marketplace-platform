-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The order reference (owner decision 2026-11-29), step 1 of 5. The storefront showed the first 8
-- characters of the order id, a version 7 UUID: they are its time, so every order placed within
-- about 65 seconds showed the same reference, and the admin and seller panels each showed another
-- part of an id. Each order now stores one random code of 8 characters of Crockford base 32 (shown
-- as MP-XXXX-XXXX), unique in the Market, and each seller order its position in the order (shown as
-- MP-XXXX-XXXX-2). Both are written once, at placement, and never change (no UPDATE grant).
--
-- Rolling deploy (Mojtaba, PR 1523): the API that is still running while this ships inserts orders
-- without either column. So nothing here waits for the new code: the reference gets a database
-- default (a fresh random code) and the position a BEFORE INSERT trigger (the next place in the
-- order; checkout inserts an order's seller orders in seller id order, in one statement). The new
-- code writes both itself. Steps 2 to 5 backfill, index and set NOT NULL with no long lock, in
-- separate files.
--
-- This file is catalogue changes only, under a short ACCESS EXCLUSIVE lock: nullable columns
-- without a default in ADD COLUMN (no table rewrite), the default set afterwards (new rows only)
-- and CHECKs added NOT VALID (no scan; enforced on new rows at once, validated in step 5).

-- A fresh code: 8 characters, each uniform over the alphabet. The random bytes come from
-- gen_random_uuid() (a CSPRNG); only its fully random bytes are used (not the version and variant
-- bytes 6 and 8), and 256 is a multiple of 32, so there is no modulo bias.
CREATE FUNCTION "ordering"."new_order_reference"() RETURNS CHAR(8) LANGUAGE plpgsql VOLATILE
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  alphabet CONSTANT TEXT := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  bytes BYTEA := uuid_send(gen_random_uuid());
  code TEXT := '';
  item INT;
BEGIN
  FOREACH item IN ARRAY ARRAY[0, 1, 2, 3, 4, 5, 10, 11] LOOP
    code := code || substr(alphabet, (get_byte(bytes, item) % 32) + 1, 1);
  END LOOP;
  RETURN code;
END
$$;
REVOKE EXECUTE ON FUNCTION "ordering"."new_order_reference"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "ordering"."new_order_reference"() TO "mondapac_app";

-- The position of a seller order inserted without one: the next place in its order.
CREATE FUNCTION "ordering"."seller_orders_default_position"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT COALESCE(MAX(s."position"), 0) + 1 INTO NEW."position"
    FROM "ordering"."seller_orders" AS s
   WHERE s."market_id" = NEW."market_id" AND s."order_id" = NEW."order_id";
  RETURN NEW;
END
$$;
REVOKE EXECUTE ON FUNCTION "ordering"."seller_orders_default_position"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "ordering"."seller_orders_default_position"() TO "mondapac_app";

ALTER TABLE "ordering"."orders" ADD COLUMN "reference" CHAR(8);
ALTER TABLE "ordering"."orders" ALTER COLUMN "reference" SET DEFAULT "ordering"."new_order_reference"();
ALTER TABLE "ordering"."seller_orders" ADD COLUMN "position" SMALLINT;

CREATE TRIGGER "seller_orders_default_position" BEFORE INSERT ON "ordering"."seller_orders"
  FOR EACH ROW WHEN (NEW."position" IS NULL)
  EXECUTE FUNCTION "ordering"."seller_orders_default_position"();

ALTER TABLE "ordering"."orders"
  ADD CONSTRAINT "orders_reference_check" CHECK ("reference" ~ '^[0-9A-HJKMNP-TV-Z]{8}$') NOT VALID,
  ADD CONSTRAINT "orders_reference_not_null" CHECK ("reference" IS NOT NULL) NOT VALID;
ALTER TABLE "ordering"."seller_orders"
  ADD CONSTRAINT "seller_orders_position_check" CHECK ("position" >= 1) NOT VALID,
  ADD CONSTRAINT "seller_orders_position_not_null" CHECK ("position" IS NOT NULL) NOT VALID;
