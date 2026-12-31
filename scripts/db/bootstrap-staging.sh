#!/bin/sh
# Cluster bootstrap for the staging pilot's own Postgres container (docs/design/data/platform.md
# 10.7 says "production does not use" bootstrap-dev.sql's hardcoded passwords; Phase 7 will define
# the real production role/secrets process. Until then, this staging-only variant creates the
# same roles of 10.1 with passwords read from the container's environment, never hardcoded or
# committed. Runs by itself, from docker-entrypoint-initdb.d, on a fresh volume only. On a database that
# exists, run it by hand before the migrations of a release that changes the roles; running it again is
# safe (the page "Releases" of the documentation):
#   docker compose --env-file .env.production -f docker-compose.prod.yml exec -T postgres sh -s \
#     < scripts/db/bootstrap-staging.sh
set -eu

: "${POSTGRES_API_PASSWORD:?POSTGRES_API_PASSWORD is required (the mondapac_api login)}"
: "${POSTGRES_WORKER_PASSWORD:?POSTGRES_WORKER_PASSWORD is required (the mondapac_worker_login login)}"
: "${POSTGRES_OPERATOR_PASSWORD:?POSTGRES_OPERATOR_PASSWORD is required (the mondapac_operator_login login)}"
: "${POSTGRES_MIGRATOR_PASSWORD:?POSTGRES_MIGRATOR_PASSWORD is required (the mondapac_migrator login)}"

# With one password for two logins, a process that somebody took over could sign in as the other one.
twice=$(printf '%s\n' "$POSTGRES_PASSWORD" "$POSTGRES_API_PASSWORD" "$POSTGRES_WORKER_PASSWORD" \
  "$POSTGRES_OPERATOR_PASSWORD" "$POSTGRES_MIGRATOR_PASSWORD" | sort | uniq -d)
if [ -n "$twice" ]; then
  echo 'Two of the POSTGRES_*_PASSWORD values are the same. Give each database login its own.' >&2
  echo 'On a new server: correct them, start the postgres container again and run this script by hand (see its header).' >&2
  exit 1
fi

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_password="$POSTGRES_API_PASSWORD" \
  -v worker_password="$POSTGRES_WORKER_PASSWORD" \
  -v operator_password="$POSTGRES_OPERATOR_PASSWORD" \
  -v migrator_password="$POSTGRES_MIGRATOR_PASSWORD" <<'SQL'
-- Socket or loopback only, so a password substituted here never reaches a remote cluster.
DO $guard$
BEGIN
  IF inet_server_addr() IS NOT NULL
     AND NOT (inet_server_addr() <<= inet '127.0.0.0/8' OR inet_server_addr() = inet '::1') THEN
    RAISE EXCEPTION 'bootstrap-staging.sh runs only over the Unix socket or loopback'
      USING HINT = 'Connect with psql inside the container, without -h.';
  END IF;
END
$guard$;

BEGIN;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'mondapac_app') THEN
    CREATE ROLE mondapac_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'mondapac_api') THEN
    CREATE ROLE mondapac_api LOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'mondapac_worker') THEN
    CREATE ROLE mondapac_worker NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'mondapac_worker_login') THEN
    CREATE ROLE mondapac_worker_login LOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'mondapac_operator') THEN
    CREATE ROLE mondapac_operator NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'mondapac_operator_login') THEN
    CREATE ROLE mondapac_operator_login LOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'mondapac_migrator') THEN
    CREATE ROLE mondapac_migrator LOGIN;
  END IF;
END
$roles$;

-- The group every migration grants to. Member of no role, owns nothing.
ALTER ROLE mondapac_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

-- The application's login: member of the group only.
ALTER ROLE mondapac_api LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
  NOBYPASSRLS PASSWORD :'app_password';
GRANT mondapac_app TO mondapac_api;

-- What only the worker may do, and what only the operator commands may do: a group each, member of
-- mondapac_app. A migration grants the extra rights (the worker alone inserts audit seals). The
-- operator commands alone open an epoch of the audit chain (docs/design/data/platform.md 11.13).
ALTER ROLE mondapac_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT mondapac_app TO mondapac_worker;
ALTER ROLE mondapac_operator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT mondapac_app TO mondapac_operator;

-- Their logins: each a member of its own group only.
ALTER ROLE mondapac_worker_login LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
  NOBYPASSRLS PASSWORD :'worker_password';
GRANT mondapac_worker TO mondapac_worker_login;
ALTER ROLE mondapac_operator_login LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
  NOBYPASSRLS PASSWORD :'operator_password';
GRANT mondapac_operator TO mondapac_operator_login;

-- Same role settings as bootstrap-dev.sql (docs/design/data/platform.md 10.7, K1a).
-- transaction_timeout (PostgreSQL 17) ends a transaction of any shape after 40 s, so no row that
-- our own code writes to the audit log appears later than the settle window of the sealer. A job's
-- lock transaction switches it off for itself (advisory-job-lock.ts). It does not bind an
-- attacker: any session may change it.
DO $settings$
DECLARE
  login text;
BEGIN
  FOREACH login IN ARRAY ARRAY['mondapac_api', 'mondapac_worker_login', 'mondapac_operator_login']
  LOOP
    EXECUTE format('ALTER ROLE %I SET statement_timeout = %L', login, '30s');
    EXECUTE format('ALTER ROLE %I SET lock_timeout = %L', login, '3s');
    EXECUTE format('ALTER ROLE %I SET idle_in_transaction_session_timeout = %L', login, '60s');
    IF current_setting('server_version_num')::int >= 170000 THEN
      EXECUTE format('ALTER ROLE %I SET transaction_timeout = %L', login, '40s');
    END IF;
  END LOOP;
END
$settings$;

-- The migration role owns the database and everything in it.
ALTER ROLE mondapac_migrator LOGIN NOSUPERUSER CREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  PASSWORD :'migrator_password';
GRANT pg_signal_backend TO mondapac_migrator;

DO $database$
BEGIN
  EXECUTE format('ALTER DATABASE %I OWNER TO mondapac_migrator', current_database());
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO mondapac_app', current_database());
END
$database$;

-- Memberships are only added above, so a leftover one would survive a re-run (10.1: the group
-- belongs to nothing, each login to its own group only, the migration role to neither).
DO $$
DECLARE
  stray text;
BEGIN
  SELECT string_agg(format('%s in %s', member.rolname, grp.rolname), ', ') INTO stray
    FROM pg_catalog.pg_auth_members m
    JOIN pg_catalog.pg_roles member ON member.oid = m.member
    JOIN pg_catalog.pg_roles grp ON grp.oid = m.roleid
   WHERE member.rolname = 'mondapac_app'
      OR (member.rolname IN ('mondapac_api', 'mondapac_worker', 'mondapac_operator')
          AND grp.rolname <> 'mondapac_app')
      OR (member.rolname = 'mondapac_worker_login' AND grp.rolname <> 'mondapac_worker')
      OR (member.rolname = 'mondapac_operator_login' AND grp.rolname <> 'mondapac_operator')
      OR (member.rolname = 'mondapac_migrator' AND grp.rolname <> 'pg_signal_backend');
  IF stray IS NOT NULL THEN
    RAISE EXCEPTION 'unexpected role memberships: %', stray
      USING HINT = 'REVOKE them as the cluster superuser, then run this again.';
  END IF;
END
$$;

COMMIT;
SQL
