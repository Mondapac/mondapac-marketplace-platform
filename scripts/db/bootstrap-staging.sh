#!/bin/sh
# Cluster bootstrap for the staging pilot's own Postgres container (docs/design/data/platform.md
# 10.7 says "production does not use" bootstrap-dev.sql's hardcoded passwords; Phase 7 will define
# the real production role/secrets process. Until then, this staging-only variant creates the
# same three roles of 10.1 with passwords read from the container's environment, never hardcoded
# or committed. Runs once, from docker-entrypoint-initdb.d, on a fresh volume only.
set -eu

: "${POSTGRES_API_PASSWORD:?POSTGRES_API_PASSWORD is required (the mondapac_api login)}"
: "${POSTGRES_MIGRATOR_PASSWORD:?POSTGRES_MIGRATOR_PASSWORD is required (the mondapac_migrator login)}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_password="$POSTGRES_API_PASSWORD" \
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

-- Same role settings as bootstrap-dev.sql (docs/design/data/platform.md 10.7, K1a).
ALTER ROLE mondapac_api SET statement_timeout = '30s';
ALTER ROLE mondapac_api SET lock_timeout = '3s';
ALTER ROLE mondapac_api SET idle_in_transaction_session_timeout = '60s';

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

COMMIT;
SQL
