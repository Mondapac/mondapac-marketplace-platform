-- Reviews v2 phase 3: a buyer's report of a review waits (status `waiting`) until the Market's
-- number of buyers has reported the review; then the waiting reports open together and the review
-- shows in the Reported tab. A store's report opens at once, as before. No new column or grant: the
-- application role already updates `status`.
SET lock_timeout = '5s';

ALTER TABLE "reviews"."review_reports"
  DROP CONSTRAINT "review_reports_status_check",
  ADD CONSTRAINT "review_reports_status_check" CHECK ("status" IN ('waiting', 'open', 'dismissed', 'actioned'));
