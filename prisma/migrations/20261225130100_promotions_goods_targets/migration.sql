-- Marketing plan PR 2.1: a promotion may name a category, a brand or a collection (a storefront
-- showcase with hand-picked products) instead of single products. The rows are ids, so
-- "promotion_targets_value_check" (a lowercase uuid for every kind but ZONE) already fits them, and
-- the primary key, the foreign key and the grants stay as they are. The new list holds the old one,
-- so every stored row passes; the table is small and is scanned once under the lock.
SET lock_timeout = '5s';

ALTER TABLE "promotions"."promotion_targets"
  DROP CONSTRAINT "promotion_targets_kind_check",
  ADD CONSTRAINT "promotion_targets_kind_check" CHECK ("kind" IN ('PRODUCT', 'CATEGORY', 'BRAND', 'COLLECTION', 'SELLER', 'ZONE'));
