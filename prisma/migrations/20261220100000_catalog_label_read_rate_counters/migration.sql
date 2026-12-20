-- The label photo reading of the Food facts card (diet and allergen plan 8b, DA2 part 5; ADR-0061).
-- Three counters of catalog.rate_counters (data design 3.26, keyed hash only): a burst cap per
-- account, a day cap per seller and a day ceiling for the whole Market, each counted before the
-- model is called. No table, no grant, no column.

-- Safety (docs/design/data/catalog.md 8.2): a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "catalog"."rate_counters" DROP CONSTRAINT "rate_counters_kind_check";
ALTER TABLE "catalog"."rate_counters"
  ADD CONSTRAINT "rate_counters_kind_check" CHECK ("kind" IN (
    'draft-save.account.minute', 'draft-save.account.day',
    'claim-text-check.account.minute', 'claim-text-check.account.day',
    'submit.seller.hour', 'photo-upload.seller.day', 'search.account.minute',
    'import-start.seller.day', 'ai-suggest.seller.day', 'reviewer-mail.market.hour',
    'platform-import-check.account.hour', 'platform-import-check.account.day',
    'platform-import-start.account.day',
    'seller-import-check.seller.hour', 'seller-import-check.seller.day',
    'import-photo.seller.minute', 'import-photo.seller.day', 'add-sizes.account.hour',
    'category-propose.seller.day',
    'ai-suggest.account.day', 'ai-suggest.account.minute', 'ai-suggest.market.day',
    'submit-preview.seller.minute', 'submit-preview.seller.day',
    'submit-preview-contact.seller.month',
    'label-read.account.minute', 'label-read.seller.day', 'label-read.market.day'));
