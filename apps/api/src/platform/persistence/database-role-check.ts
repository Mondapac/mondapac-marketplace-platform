/**
 * The start-up self-check of the database role (docs/design/data/platform.md 10.8). The
 * application connects as a login in `mondapac_app` and nothing more; a mis-wired secret (the
 * migration URL, a superuser, an extra membership) must stop the process before it serves a
 * request. The tests run the same check as the owner (refused) and as the application (passes).
 */

/** Why the connected role was refused; stable codes, never the URL. */
export type RoleProblemCode =
  | 'session_role'
  | 'role_attribute'
  | 'role_membership'
  | 'owner_membership'
  | 'create_on_database'
  | 'create_on_schema'
  | 'temporary_on_database'
  | 'audit_log_privilege'
  | 'security_events_privilege'
  | 'audit_seal_insert'
  | 'worker_group_missing'
  | 'role_timeouts';

export interface RoleProblem {
  readonly code: RoleProblemCode;
  /** The role, schema or attribute concerned, where one applies. */
  readonly subject: string | null;
}

/** The group role every login of the application belongs to (10.1). */
export const APPLICATION_GROUP_ROLE = 'mondapac_app';

/** The group of the worker's login (10.1): it alone may insert into the seal tables (11.6). */
export const WORKER_GROUP_ROLE = 'mondapac_worker';

/**
 * Whose login is checked: the `worker` role has one of its own; every other process (`api`,
 * `photo-worker` and the operator commands) runs as the application's.
 */
export type LoginKind = 'application' | 'worker';

/** Schemas that are not PostgreSQL's own; `n` is `pg_namespace`. */
const USER_SCHEMA = `n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_%'`;

const allowedGroups = (login: LoginKind): string =>
  (login === 'worker' ? [APPLICATION_GROUP_ROLE, WORKER_GROUP_ROLE] : [APPLICATION_GROUP_ROLE])
    .map((group) => `'${group}'`)
    .join(', ');

/** The worker must hold its group's rights, or the sealer fails at its first run and not at start. */
const WORKER_GROUP_MISSING = `
SELECT 'worker_group_missing', '${WORKER_GROUP_ROLE}'
 WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles r
                    WHERE r.rolname = '${WORKER_GROUP_ROLE}'
                      AND pg_catalog.pg_has_role(current_user, r.oid, 'USAGE'))`;

/** Nobody but the worker may add a seal or a checkpoint (11.6; ADR-0032). */
const SEAL_INSERT = `
SELECT 'audit_seal_insert', t.name
  FROM (VALUES ('platform.audit_log_seal'), ('platform.audit_chain_checkpoint')) AS v(name)
 CROSS JOIN LATERAL (SELECT v.name, pg_catalog.to_regclass(v.name) AS rel) AS t
 WHERE t.rel IS NOT NULL AND pg_catalog.has_any_column_privilege(t.rel, 'INSERT')`;

/**
 * One row per problem; no row means the role is what the application may run as. Both the
 * session user and the current user are checked: a privileged login that switches to the
 * application role (`options=-c role=...`, `ALTER ROLE ... SET role`) could `SET ROLE` back.
 */
export const roleProblemsSql = (login: LoginKind): string => `
SELECT 'session_role' AS code, session_user::text AS subject
 WHERE session_user <> current_user
UNION ALL
SELECT 'role_attribute', r.rolname || '.' || a.attribute
  FROM pg_catalog.pg_roles r
 CROSS JOIN LATERAL (VALUES ('rolsuper', r.rolsuper), ('rolcreaterole', r.rolcreaterole),
                            ('rolcreatedb', r.rolcreatedb), ('rolreplication', r.rolreplication),
                            ('rolbypassrls', r.rolbypassrls)) AS a (attribute, granted)
 WHERE r.rolname IN (current_user, session_user) AND a.granted
UNION ALL
SELECT 'role_membership', r.rolname
  FROM pg_catalog.pg_roles r
 WHERE r.rolname NOT IN (current_user, ${allowedGroups(login)})
   AND pg_catalog.pg_has_role(current_user, r.oid, 'MEMBER')
UNION ALL
SELECT 'owner_membership', pg_catalog.pg_get_userbyid(owner)
  FROM (SELECT d.datdba AS owner FROM pg_catalog.pg_database d
         WHERE d.datname = pg_catalog.current_database()
        UNION
        SELECT n.nspowner FROM pg_catalog.pg_namespace n WHERE ${USER_SCHEMA}
        UNION
        SELECT c.relowner FROM pg_catalog.pg_class c
          JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE ${USER_SCHEMA}
        UNION
        SELECT p.proowner FROM pg_catalog.pg_proc p
          JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE ${USER_SCHEMA}
       ) AS owners
 WHERE pg_catalog.pg_has_role(current_user, owner, 'MEMBER')
UNION ALL
SELECT 'create_on_database', NULL
 WHERE pg_catalog.has_database_privilege(pg_catalog.current_database(), 'CREATE')
UNION ALL
SELECT 'create_on_schema', n.nspname
  FROM pg_catalog.pg_namespace n
 WHERE pg_catalog.has_schema_privilege(n.oid, 'CREATE')
UNION ALL
SELECT 'temporary_on_database', NULL
 WHERE pg_catalog.has_database_privilege(pg_catalog.current_database(), 'TEMPORARY')
UNION ALL
SELECT 'audit_log_privilege', t.name
  FROM (VALUES ('platform.audit_log'), ('platform.audit_log_seal'),
               ('platform.audit_chain_checkpoint')) AS v(name)
 CROSS JOIN LATERAL (SELECT v.name, pg_catalog.to_regclass(v.name) AS rel) AS t
 WHERE t.rel IS NOT NULL
   AND (pg_catalog.has_table_privilege(t.rel, 'UPDATE, DELETE, TRUNCATE, TRIGGER')
        OR pg_catalog.has_any_column_privilege(t.rel, 'UPDATE')
        -- MAINTAIN (PostgreSQL 17) allows LOCK TABLE, which could block audit writes.
        OR CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 170000
                THEN pg_catalog.has_table_privilege(t.rel, 'MAINTAIN')
                ELSE false END)
UNION ALL
-- The security event tables (docs/design/data/platform.md 13): the application
-- holds SELECT, INSERT and DELETE (the retention job; a trigger refuses a recent row), never a
-- privilege that changes or empties a row.
SELECT 'security_events_privilege', t.name
  FROM (VALUES ('platform.security_events'), ('platform.security_events_archive')) AS v(name)
 CROSS JOIN LATERAL (SELECT v.name, pg_catalog.to_regclass(v.name) AS rel) AS t
 WHERE t.rel IS NOT NULL
   AND (pg_catalog.has_table_privilege(t.rel, 'UPDATE, TRUNCATE, TRIGGER')
        OR pg_catalog.has_any_column_privilege(t.rel, 'UPDATE')
        OR CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 170000
                THEN pg_catalog.has_table_privilege(t.rel, 'MAINTAIN')
                ELSE false END)
UNION ALL
${login === 'worker' ? WORKER_GROUP_MISSING : SEAL_INSERT}
ORDER BY 1, 2`;

/** One row of the start-up queries, as any client returns it. */
type QueryRow = Readonly<Record<string, unknown>>;

/** The connected role's own settings (`ALTER ROLE ... SET`), as `name=value` entries. */
export const ROLE_CONFIG_SQL = `
SELECT r.rolconfig FROM pg_catalog.pg_roles r WHERE r.rolname = current_user`;

/**
 * The timeouts in force on this connection: connection options (`?options=-c ...` in the
 * URL) and `SET` override the role's settings, so the role alone is not enough (Hassan).
 */
export const SESSION_TIMEOUTS_SQL = `
SELECT pg_catalog.current_setting('statement_timeout') AS statement_timeout,
       pg_catalog.current_setting('lock_timeout') AS lock_timeout,
       pg_catalog.current_setting('idle_in_transaction_session_timeout')
         AS idle_in_transaction_session_timeout,
       pg_catalog.current_setting('transaction_timeout', true) AS transaction_timeout,
       pg_catalog.current_setting('server_version_num')::int AS server_version`;

/**
 * The ceiling of each timeout every application login must carry in its own settings
 * (10.7 role settings, K1a; 10.8 `role_timeouts`), in milliseconds.
 */
export const ROLE_TIMEOUT_CEILINGS_MS: Readonly<Record<string, number>> = Object.freeze({
  statement_timeout: 30_000,
  lock_timeout: 3_000,
  idle_in_transaction_session_timeout: 60_000,
  transaction_timeout: 40_000,
});

/** The first PostgreSQL that knows `transaction_timeout`; an older server is not asked for it. */
const TRANSACTION_TIMEOUT_SINCE = 170_000;

/** The timeouts a server of this version must have in force; an unknown version needs them all. */
function requiredTimeouts(serverVersion: unknown): string[] {
  const names = Object.keys(ROLE_TIMEOUT_CEILINGS_MS);
  return typeof serverVersion === 'number' && serverVersion < TRANSACTION_TIMEOUT_SINCE
    ? names.filter((name) => name !== 'transaction_timeout')
    : names;
}

/** PostgreSQL's time units for a setting whose base unit is the millisecond. */
const TIME_UNITS_MS: Readonly<Record<string, number>> = Object.freeze({
  us: 0.001,
  ms: 1,
  s: 1_000,
  min: 60_000,
  h: 3_600_000,
  d: 86_400_000,
});

/** A time setting in milliseconds (no unit means milliseconds), or null when unreadable. */
export function settingMilliseconds(value: string): number | null {
  const match = /^\s*(\d+(?:\.\d+)?)\s*([a-z]*)\s*$/.exec(value);
  if (match === null) return null;
  const unit = match[2]!;
  if (unit !== '' && !Object.hasOwn(TIME_UNITS_MS, unit)) return null;
  const ms = Number(match[1]) * (unit === '' ? 1 : TIME_UNITS_MS[unit]!);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * `role_timeouts` (10.8): each timeout of {@link ROLE_TIMEOUT_CEILINGS_MS} is present in the
 * role's own settings, above zero and at most its ceiling. Presence and ceiling only, not
 * equality. A database-level setting does not count, by design. An unreadable value fails.
 */
export function roleTimeoutProblems(
  rolconfig: readonly string[] | null,
  serverVersion?: unknown,
): RoleProblem[] {
  const settings = new Map<string, string>();
  for (const entry of rolconfig ?? []) {
    const separator = entry.indexOf('=');
    if (separator > 0) settings.set(entry.slice(0, separator), entry.slice(separator + 1));
  }
  return timeoutProblems(settings, serverVersion, (name) => name);
}

/**
 * The same bounds on the values in force on the connection ({@link SESSION_TIMEOUTS_SQL});
 * the subject is `session.<name>`.
 */
export function sessionTimeoutProblems(row: QueryRow | undefined): RoleProblem[] {
  const settings = new Map<string, string>();
  for (const name of Object.keys(ROLE_TIMEOUT_CEILINGS_MS)) {
    const value = row?.[name];
    if (typeof value === 'string') settings.set(name, value);
  }
  return timeoutProblems(settings, row?.server_version, (name) => `session.${name}`);
}

function timeoutProblems(
  settings: ReadonlyMap<string, string>,
  serverVersion: unknown,
  subjectOf: (name: string) => string,
): RoleProblem[] {
  return requiredTimeouts(serverVersion)
    .filter((name) => {
      const ceiling = ROLE_TIMEOUT_CEILINGS_MS[name]!;
      const value = settings.get(name);
      const ms = value === undefined ? null : settingMilliseconds(value);
      return ms === null || ms <= 0 || ms > ceiling;
    })
    .map((name) => ({ code: 'role_timeouts' as const, subject: subjectOf(name) }));
}

/**
 * Runs {@link roleProblemsSql}, {@link ROLE_CONFIG_SQL} and {@link SESSION_TIMEOUTS_SQL}
 * through any client, on one of the pool's connections; an error
 * while running them propagates. The `role_timeouts` problems come last.
 */
export async function findRoleProblems(
  login: LoginKind,
  query: (sql: string) => Promise<readonly QueryRow[]>,
): Promise<RoleProblem[]> {
  const rows = await query(roleProblemsSql(login));
  const problems = rows.map((row) => ({
    code: row.code as RoleProblemCode,
    subject: (row.subject as string | null) ?? null,
  }));
  const config = await query(ROLE_CONFIG_SQL);
  const rolconfig = (config[0]?.rolconfig as readonly string[] | null | undefined) ?? null;
  const session = await query(SESSION_TIMEOUTS_SQL);
  return [
    ...problems,
    ...roleTimeoutProblems(rolconfig, session[0]?.server_version),
    ...sessionTimeoutProblems(session[0]),
  ];
}
