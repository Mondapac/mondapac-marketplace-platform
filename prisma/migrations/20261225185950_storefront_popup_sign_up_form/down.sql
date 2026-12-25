-- Reverses 20261225185950_storefront_popup_sign_up_form. Refused while a version is a sign-up form or
-- a picture-only popup, which the older checks do not allow; versions are insert-only, so once one
-- was saved keep these checks and roll back the code alone (pause the sign-up forms first).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DO $$
BEGIN
  IF EXISTS (SELECT FROM "storefront"."popup_versions" WHERE "content" ? 'layout') THEN
    RAISE EXCEPTION 'storefront.popup_versions holds a sign-up form or a picture-only popup';
  END IF;
END; $$;

-- `popups` first, as every write locks them.
ALTER TABLE "storefront"."popups"
  DROP CONSTRAINT "popups_window_check",
  ADD CONSTRAINT "popups_window_check" CHECK (
    "ends_at" > "starts_at" AND "ends_at" <= "starts_at" + interval '2160 hours');

ALTER TABLE "storefront"."popup_versions"
  DROP CONSTRAINT "popup_versions_content_check",
  ADD CONSTRAINT "popup_versions_content_check" CHECK (
    jsonb_typeof("content") = 'object'
    AND octet_length("content"::text) <= 8192
    AND "content" ? 'headline'
    AND jsonb_typeof("content" -> 'headline') = 'string'
    AND char_length("content" ->> 'headline') BETWEEN 1 AND 60
    AND "content" ? 'ctaLabel'
    AND jsonb_typeof("content" -> 'ctaLabel') = 'string'
    AND char_length("content" ->> 'ctaLabel') BETWEEN 1 AND 24
    AND "content" ? 'ctaPath'
    AND jsonb_typeof("content" -> 'ctaPath') = 'string'
    AND ("content" ->> 'ctaPath') ~ '^/'
    AND ("content" ->> 'ctaPath') !~ '^//'
    AND char_length("content" ->> 'ctaPath') <= 200
    AND (NOT "content" ? 'body' OR (jsonb_typeof("content" -> 'body') = 'string'
      AND char_length("content" ->> 'body') <= 160))),
  DROP CONSTRAINT "popup_versions_window_check",
  ADD CONSTRAINT "popup_versions_window_check" CHECK (
    "ends_at" > "starts_at" AND "ends_at" <= "starts_at" + interval '2160 hours');
