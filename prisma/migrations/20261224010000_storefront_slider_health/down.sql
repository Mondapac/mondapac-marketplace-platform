-- Reverses 20261224010000_storefront_slider_health.
-- Only the bell's memory is lost: the next check rings once more for warnings that are still open.
SET lock_timeout = '5s';
DROP TABLE "storefront"."slider_health";
