-- Runs before `prisma migrate deploy` (package.json db:migrate, apps/api/Dockerfile): a migration that names
-- a missing role fails half-way, and Prisma then refuses every later one until it is resolved by hand.
-- The roles are made by the cluster bootstrap, never by a migration (docs/design/data/platform.md 10.1).
DO $$
DECLARE
  missing text;
BEGIN
  SELECT string_agg(name, ', ') INTO missing
    FROM unnest(ARRAY['mondapac_app', 'mondapac_worker', 'mondapac_operator']) AS name
   WHERE pg_catalog.to_regrole(name) IS NULL;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'nothing was migrated: the database roles % do not exist yet. Run the bootstrap first: "pnpm db:bootstrap" on a developer machine, scripts/db/bootstrap-staging.sh on a server (documentation, page Releases).', missing;
  END IF;
END
$$;
