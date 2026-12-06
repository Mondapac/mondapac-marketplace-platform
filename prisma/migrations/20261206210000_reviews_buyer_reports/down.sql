-- Reverses 20261206210000_reviews_buyer_reports. Refused while a buyer's report is waiting: the old
-- statuses cannot hold it, and opening or dismissing it here would be a decision nobody made.
SET lock_timeout = '5s';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "reviews"."review_reports" WHERE "status" = 'waiting') THEN
    RAISE EXCEPTION 'reviews.review_reports holds waiting buyer reports; the down migration would lose their state';
  END IF;
END $$;

ALTER TABLE "reviews"."review_reports"
  DROP CONSTRAINT "review_reports_status_check",
  ADD CONSTRAINT "review_reports_status_check" CHECK ("status" IN ('open', 'dismissed', 'actioned'));
