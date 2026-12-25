-- Reverses 20261225186200_languages_preview_surface. The older code knows the site's previews only,
-- so an open preview of a panel is ended first (a preview lasts an hour at most).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

UPDATE "languages"."preview_sessions"
  SET "ended_at" = GREATEST(now(), "created_at")
  WHERE "surface" <> 'site' AND "ended_at" IS NULL;

ALTER TABLE "languages"."preview_sessions"
  DROP CONSTRAINT "preview_sessions_surface_check",
  DROP COLUMN "surface";
