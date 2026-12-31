-- Cluster bootstrap for development and CI only (docs/design/data/platform.md 10.7).
--
-- Creates the database roles of 10.1 and hands the current database to the migration
-- role. Run it as the cluster superuser, over the Unix socket, while connected to the
-- application database:
--   docker compose: runs once on a fresh volume (/docker-entrypoint-initdb.d), and again with
--                   `pnpm db:bootstrap` when the role model changes
--   native PostgreSQL: psql -d mondapac -f scripts/db/bootstrap-dev.sql
--
-- The passwords are local-only defaults, never secrets. The file refuses to run against a
-- cluster that is not on this machine. It converges: running it again is safe.
-- Production does not use this file (10.7, Phase 7).

\set ON_ERROR_STOP on

-- Socket or loopback only, so these known passwords never land on a remote cluster.
DO $guard$
BEGIN
  IF inet_server_addr() IS NOT NULL
     AND NOT (inet_server_addr() <<= inet '127.0.0.0/8' OR inet_server_addr() = inet '::1') THEN
    RAISE EXCEPTION 'bootstrap-dev.sql runs only over the Unix socket or loopback'
      USING HINT = 'Connect with psql inside the container or on this machine, without -h.';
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
  NOBYPASSRLS PASSWORD 'mondapac_api';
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
  NOBYPASSRLS PASSWORD 'mondapac_worker_login';
GRANT mondapac_worker TO mondapac_worker_login;
ALTER ROLE mondapac_operator_login LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
  NOBYPASSRLS PASSWORD 'mondapac_operator_login';
GRANT mondapac_operator TO mondapac_operator_login;

-- Role settings of every application login (10.7, K1a): they bound what a stuck statement, a
-- lock wait or an idle transaction can hold. ALTER ROLE ... SET without IN DATABASE; never on
-- the group (its settings do not reach members) and never on the migration role (long DDL).
-- No login sets default_transaction_isolation or default_transaction_read_only. Order: pool
-- wait 2 s < lock_timeout 3 s < UnitOfWork 5 s < statement_timeout 30 s. ALTER ROLE SET
-- overwrites, so a re-run converges.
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

-- The migration role owns the database and everything in it. CREATEDB and pg_signal_backend
-- serve the throwaway databases of the tests and scripts (development and CI only).
ALTER ROLE mondapac_migrator LOGIN NOSUPERUSER CREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  PASSWORD 'mondapac_migrator';
GRANT pg_signal_backend TO mondapac_migrator;

-- The database: owned by the migration role; PUBLIC loses CONNECT and TEMPORARY (10.5 gap 5).
DO $database$
BEGIN
  EXECUTE format('ALTER DATABASE %I OWNER TO mondapac_migrator', current_database());
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO mondapac_app', current_database());
END
$database$;

-- Everything in the database belongs to the migration role (10.1). A volume created before
-- these roles existed holds objects of the old superuser: it is recreated, not converted.
DO $ownership$
DECLARE
  offending text;
BEGIN
  SELECT string_agg(name, ', ' ORDER BY name) INTO offending
    FROM (
      SELECT n.nspname AS name
        FROM pg_catalog.pg_namespace n
       WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'public')
         AND n.nspname NOT LIKE 'pg\_%'
         AND n.nspowner <> 'mondapac_migrator'::regrole
      UNION ALL
      SELECT n.nspname || '.' || c.relname
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
         AND n.nspname NOT LIKE 'pg\_%'
         AND c.relowner <> 'mondapac_migrator'::regrole
    ) AS objects;
  IF offending IS NOT NULL THEN
    RAISE EXCEPTION 'objects owned by another role than mondapac_migrator: %', offending
      USING HINT = 'This database predates the role model. Recreate it: docker compose down -v, '
                   'copy .env.example to .env, docker compose up -d, pnpm db:migrate.';
  END IF;
END
$ownership$;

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
      USING HINT = 'REVOKE them as the cluster superuser, or recreate the Compose volume.';
  END IF;
END
$$;

COMMIT;
