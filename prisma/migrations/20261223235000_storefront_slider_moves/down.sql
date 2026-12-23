-- Reverses 20261223235000_storefront_slider_moves.
-- A rollback of the release does NOT need this: the release before ignores the table. Do not run
-- it after a Market's move: the sliders and the home page keep what the move wrote, and without
-- the row the next start of this release moves the slides again (a second Home top).
SET lock_timeout = '5s';
DROP TABLE "storefront"."slider_moves";
