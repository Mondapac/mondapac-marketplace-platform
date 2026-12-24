-- Popup upgrade PR 3.4: a popup version may end with the offer it advertises. The version keeps the
-- wish; `popups.ends_at` keeps the end that approval fixed (the offer's end, at most 90 days after
-- the start). Every version there is reads as false. Code from before this migration ignores the
-- column. The table's INSERT and SELECT grants already cover it; it is never updated.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "storefront"."popup_versions" ADD COLUMN     "ends_with_offer" BOOLEAN NOT NULL DEFAULT false;

-- Hand-written: only a version with a linked offer that can end may end with it (the first-order
-- discount has no end).
ALTER TABLE "storefront"."popup_versions"
  ADD CONSTRAINT "popup_versions_ends_with_offer_check" CHECK (
    NOT "ends_with_offer" OR (
      jsonb_typeof("content" -> 'offer') IS NOT DISTINCT FROM 'object'
      AND ("content" -> 'offer' ->> 'kind') IS DISTINCT FROM 'first-order'));
