-- Settings > Storefront > Appearance, "Store header" card (translation plan 3.2, ADR-0068 decision 8):
-- the language picker of the buyer site's header, off by default, and the languages an admin ticked
-- for it. The Market's default language is always shown and is never in the list. A version saved
-- before this migration, or by an API that does not know the columns yet, reads as "off".
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "storefront"."appearance_settings"
  ADD COLUMN "language_picker" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "picker_languages" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- Hand-written check: bare language codes, no null and a bound. The use case checks that a newly
-- ticked language is published. The table holds one short row per saved version, so it is
-- validated at once.
ALTER TABLE "storefront"."appearance_settings"
  ADD CONSTRAINT "appearance_settings_picker_languages_check" CHECK (
    cardinality("picker_languages") <= 50
    AND array_position("picker_languages", NULL) IS NULL
    AND array_to_string("picker_languages", ',') ~ '^([a-z]{2,3}(,[a-z]{2,3})*)?$'
    -- One code per element: refuses an empty element and two codes in one element.
    AND string_to_array(array_to_string("picker_languages", ','), ',') = "picker_languages");
