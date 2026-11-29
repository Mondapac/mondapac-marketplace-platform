-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The order reference (owner decision 2026-11-29). The storefront showed the first 8 characters of
-- the order id, which is a version 7 UUID: they are its time, so every order placed within about
-- 65 seconds showed the same reference, and the admin and seller panels each showed another part
-- of an id. Each order now stores one random code of 8 characters of Crockford base 32 (shown as
-- MP-XXXX-XXXX), unique in the Market, and each seller order its position in the order (shown as
-- MP-XXXX-XXXX-2). Both are written once, at placement, and never change (no UPDATE grant).
ALTER TABLE "ordering"."orders" ADD COLUMN "reference" CHAR(8);
ALTER TABLE "ordering"."seller_orders" ADD COLUMN "position" SMALLINT;

-- Backfill the positions: the sellers of an order in id order, as checkout has always listed them.
UPDATE "ordering"."seller_orders" AS s
   SET "position" = ranked."position"
  FROM (
    SELECT "id", ROW_NUMBER() OVER (PARTITION BY "market_id", "order_id" ORDER BY "seller_id") AS "position"
      FROM "ordering"."seller_orders"
  ) AS ranked
 WHERE s."id" = ranked."id";

-- Backfill the references: a fresh random code for every existing order, drawn again while the
-- Market already has it. The random bytes come from gen_random_uuid() (a CSPRNG); only its fully
-- random bytes are used (not the version and variant bytes 6 and 8), and 256 is a multiple of 32,
-- so every character is uniform. Nothing about an order's old reference is kept: the old one was
-- never stored.
DO $$
DECLARE
  alphabet CONSTANT TEXT := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  positions CONSTANT INT[] := ARRAY[0, 1, 2, 3, 4, 5, 10, 11];
  bytes BYTEA;
  code TEXT;
  item INT;
  pending RECORD;
BEGIN
  FOR pending IN SELECT "id", "market_id" FROM "ordering"."orders" WHERE "reference" IS NULL LOOP
    LOOP
      bytes := uuid_send(gen_random_uuid());
      code := '';
      FOREACH item IN ARRAY positions LOOP
        code := code || substr(alphabet, (get_byte(bytes, item) % 32) + 1, 1);
      END LOOP;
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM "ordering"."orders" WHERE "market_id" = pending."market_id" AND "reference" = code
      );
    END LOOP;
    UPDATE "ordering"."orders" SET "reference" = code WHERE "id" = pending."id";
  END LOOP;
END
$$;

-- The CHECKs: the code's alphabet and length, a position from 1. NOT NULL is set after a
-- validated CHECK, so it needs no second scan.
ALTER TABLE "ordering"."orders"
  ADD CONSTRAINT "orders_reference_check" CHECK ("reference" ~ '^[0-9A-HJKMNP-TV-Z]{8}$'),
  ADD CONSTRAINT "orders_reference_not_null" CHECK ("reference" IS NOT NULL);
ALTER TABLE "ordering"."orders" ALTER COLUMN "reference" SET NOT NULL;
ALTER TABLE "ordering"."orders" DROP CONSTRAINT "orders_reference_not_null";

ALTER TABLE "ordering"."seller_orders"
  ADD CONSTRAINT "seller_orders_position_check" CHECK ("position" >= 1),
  ADD CONSTRAINT "seller_orders_position_not_null" CHECK ("position" IS NOT NULL);
ALTER TABLE "ordering"."seller_orders" ALTER COLUMN "position" SET NOT NULL;
ALTER TABLE "ordering"."seller_orders" DROP CONSTRAINT "seller_orders_position_not_null";
