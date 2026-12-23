-- Page editor PR 4.2 (design v5, section 9): a version of a page may carry a name an admin gave
-- it ("Spring sale"), shown in the Versions tab. Plain text, at most 80 characters, no control
-- characters; NULL is no name. Only the name changes after the version is written.
-- "Discard draft" marks the draft `discarded` instead of deleting it (a version is never deleted):
-- its number and layout revision stay used, so a stale editor can never match the next draft.
-- A discarded version is not listed and never restored.
SET lock_timeout = '5s';

ALTER TABLE "storefront"."page_versions" ADD COLUMN "name" TEXT;

ALTER TABLE "storefront"."page_versions"
  ADD CONSTRAINT "page_versions_name_check"
    CHECK ("name" IS NULL OR (char_length("name") BETWEEN 1 AND 80 AND "name" !~ '[[:cntrl:]]'));

GRANT UPDATE ("name") ON TABLE "storefront"."page_versions" TO "mondapac_app";

ALTER TABLE "storefront"."page_versions"
  DROP CONSTRAINT "page_versions_state_check",
  DROP CONSTRAINT "page_versions_published_check";
ALTER TABLE "storefront"."page_versions"
  ADD CONSTRAINT "page_versions_state_check"
    CHECK ("state" IN ('draft', 'published', 'retired', 'discarded')),
  ADD CONSTRAINT "page_versions_published_check" CHECK (
    ("state" IN ('draft', 'discarded') AND "published_at" IS NULL AND "published_by" IS NULL)
    OR ("state" IN ('published', 'retired') AND "published_at" IS NOT NULL AND "published_by" IS NOT NULL));
