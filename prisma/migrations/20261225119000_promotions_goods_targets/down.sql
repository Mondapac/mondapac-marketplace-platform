-- Reverses 20261225119000_promotions_goods_targets. It refuses while a promotion that names a
-- category, a brand or a collection is stored: without its targets such a promotion would mean "any
-- product". Give those promotions products, or remove them, first.
SET lock_timeout = '5s';

ALTER TABLE "promotions"."promotion_targets"
  DROP CONSTRAINT "promotion_targets_kind_check",
  ADD CONSTRAINT "promotion_targets_kind_check" CHECK ("kind" IN ('PRODUCT', 'SELLER', 'ZONE'));
