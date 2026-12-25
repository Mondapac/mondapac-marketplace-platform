-- Guest sign-up PR 1.1: a popup version may be a sign-up form, and a sign-up form may have no end.
-- "No end" is one fixed moment, 9999-12-31 (the application's NO_END), and not NULL: code from
-- before this migration reads `ends_at` as a moment. Only constraints change, no row.
--
-- The content check now follows the layout. The old one wanted a headline, a button and its path of
-- every version, so it also refused the picture-only popup of 20261224140000 (popup upgrade PR 3.7).
-- A version without a layout is a card and is checked as before. No version should have a layout yet;
-- count them before the deploy, since a row with an unknown one stops this migration:
--   SELECT count(*) FROM storefront.popup_versions WHERE content ? 'layout';   -- expected: 0
-- Both tables are small (a Market's admin popups), so the checks are validated here.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "storefront"."popups"
  DROP CONSTRAINT "popups_window_check",
  ADD CONSTRAINT "popups_window_check" CHECK (
    "ends_at" > "starts_at" AND (
      "ends_at" <= "starts_at" + interval '2160 hours'
      OR ("ends_at" = timestamptz '9999-12-31 00:00:00+00' AND "format" = 'modal')));

ALTER TABLE "storefront"."popup_versions"
  DROP CONSTRAINT "popup_versions_window_check",
  ADD CONSTRAINT "popup_versions_window_check" CHECK (
    "ends_at" > "starts_at" AND (
      "ends_at" <= "starts_at" + interval '2160 hours'
      OR ("ends_at" = timestamptz '9999-12-31 00:00:00+00'
        AND ("content" ->> 'layout') IS NOT DISTINCT FROM 'sign-up'))),
  DROP CONSTRAINT "popup_versions_content_check",
  ADD CONSTRAINT "popup_versions_content_check" CHECK (
    jsonb_typeof("content") = 'object'
    AND octet_length("content"::text) <= 8192
    AND CASE coalesce("content" ->> 'layout', 'card')
      WHEN 'card' THEN
        jsonb_typeof("content" -> 'headline') IS NOT DISTINCT FROM 'string'
        AND char_length("content" ->> 'headline') BETWEEN 1 AND 60
        AND jsonb_typeof("content" -> 'ctaLabel') IS NOT DISTINCT FROM 'string'
        AND char_length("content" ->> 'ctaLabel') BETWEEN 1 AND 24
        AND jsonb_typeof("content" -> 'ctaPath') IS NOT DISTINCT FROM 'string'
        AND ("content" ->> 'ctaPath') ~ '^/'
        AND ("content" ->> 'ctaPath') !~ '^//'
        AND char_length("content" ->> 'ctaPath') <= 200
        AND (NOT "content" ? 'body' OR (jsonb_typeof("content" -> 'body') = 'string'
          AND char_length("content" ->> 'body') <= 160))
      WHEN 'picture' THEN
        "format" = 'modal'
        AND jsonb_typeof("content" -> 'picture' -> 'desktop' -> 'ref') IS NOT DISTINCT FROM 'string'
        AND jsonb_typeof("content" -> 'picture' -> 'description') IS NOT DISTINCT FROM 'string'
        AND char_length("content" -> 'picture' ->> 'description') BETWEEN 1 AND 250
      WHEN 'sign-up' THEN
        "format" = 'modal'
        AND jsonb_typeof("content" -> 'headline') IS NOT DISTINCT FROM 'string'
        AND char_length("content" ->> 'headline') BETWEEN 1 AND 60
        AND NOT "content" ?| ARRAY['eyebrow', 'ctaLabel', 'ctaPath', 'image', 'picture']
        AND (NOT "content" ? 'body' OR (jsonb_typeof("content" -> 'body') = 'string'
          AND char_length("content" ->> 'body') <= 160))
        AND CASE WHEN "content" ? 'benefits'
          THEN CASE WHEN jsonb_typeof("content" -> 'benefits') = 'array'
            THEN jsonb_array_length("content" -> 'benefits') BETWEEN 1 AND 3
              AND NOT jsonb_path_exists("content" -> 'benefits',
                'strict $[*] ? (@.type() != "string" || !(@ like_regex "^.{1,60}$" flag "s"))')
            ELSE false END
          ELSE true END
      ELSE false
    END);
