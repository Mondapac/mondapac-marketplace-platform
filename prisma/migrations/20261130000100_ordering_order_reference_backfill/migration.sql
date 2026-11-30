-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The order reference, step 2 of 5: backfill. Set-based UPDATEs take row locks only (ROW
-- EXCLUSIVE on the table): the running API keeps reading and inserting orders meanwhile, and its new
-- rows already carry a reference and positions (step 1). Rows the backfill touches are the ones
-- that existed before step 1.

-- The positions: the sellers of an order in id order, as checkout has always listed them.
UPDATE "ordering"."seller_orders" AS s
   SET "position" = ranked."position"
  FROM (
    SELECT "id", ROW_NUMBER() OVER (PARTITION BY "market_id", "order_id" ORDER BY "seller_id") AS "position"
      FROM "ordering"."seller_orders"
     WHERE "position" IS NULL
  ) AS ranked
 WHERE s."id" = ranked."id";

-- The references: a fresh random code for every order without one. Nothing about an order's old
-- reference is kept: it was never stored.
UPDATE "ordering"."orders" SET "reference" = "ordering"."new_order_reference"() WHERE "reference" IS NULL;

-- Two orders of one Market that drew the same code (about n^2 / 2.2 * 10^12: none at launch
-- volumes): every one but the earliest draws again, until there is no repeat left. Set-based, so
-- each pass is one sort of the table, not a lookup per row.
DO $$
BEGIN
  LOOP
    UPDATE "ordering"."orders" AS o
       SET "reference" = "ordering"."new_order_reference"()
      FROM (
        SELECT "id", ROW_NUMBER() OVER (PARTITION BY "market_id", "reference" ORDER BY "id") AS "copy"
          FROM "ordering"."orders"
      ) AS d
     WHERE o."id" = d."id" AND d."copy" > 1;
    EXIT WHEN NOT FOUND;
  END LOOP;
END
$$;
