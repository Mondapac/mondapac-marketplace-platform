-- Regular-price previews (seller assistant phase 1, PR 4a): the per-line caps on the preview get
-- their own counter kinds, per account (minute, day) and per seller (day), and the lines measured
-- against the Variant's reference (a first price) once more in `preview-reference.*`, so previewing a page of
-- a change set never uses up the seller's price-write allowance. Only the CHECK list of kinds
-- widens; no data changes. One statement, so the lock is taken once and the constraint is never
-- absent.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

ALTER TABLE "pricing"."write_rate_counters"
  DROP CONSTRAINT "write_rate_counters_kind_check",
  ADD CONSTRAINT "write_rate_counters_kind_check" CHECK ("kind" IN
    ('preview-reference.account.day', 'preview-reference.account.minute',
     'preview-reference.seller.day',
     'preview.account.day', 'preview.account.minute', 'preview.seller.day',
     'typical.account.day', 'typical.account.minute', 'typical.seller.day',
     'write.account.day', 'write.account.minute'));
