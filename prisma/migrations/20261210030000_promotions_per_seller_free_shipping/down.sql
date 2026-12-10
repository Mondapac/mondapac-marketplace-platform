SET lock_timeout = '5s';
-- Reverses 20261210030000_promotions_per_seller_free_shipping.

DROP TABLE "promotions"."seller_free_shipping_thresholds";
DROP TABLE "promotions"."free_shipping_modes";
