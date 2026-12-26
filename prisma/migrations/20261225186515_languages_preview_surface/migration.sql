-- The staff preview of a language in a panel (translation plan PR 1.3): a preview belongs to one
-- surface, so a link or a cookie made for the seller panel is unknown to the buyer site, and the
-- other way round. Every row of today is the site's; a constant default, so no row is rewritten.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "languages"."preview_sessions"
  ADD COLUMN "surface" VARCHAR(16) NOT NULL DEFAULT 'site',
  ADD CONSTRAINT "preview_sessions_surface_check" CHECK ("surface" IN ('site', 'seller-panel', 'admin-panel'));

-- No new grant: the application inserts the surface with the row (INSERT on the table) and never
-- changes it (UPDATE stays on the cookie hash and the two times).
