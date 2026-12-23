-- Reverses 20261223235000_storefront_slider_moves.
-- The sliders and the home page keep what the move wrote; without this row the next worker start
-- would move the slides again, so roll back the release together with this migration.
SET lock_timeout = '5s';
DROP TABLE "storefront"."slider_moves";
