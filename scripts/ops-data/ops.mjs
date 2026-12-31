#!/usr/bin/env node
// Reset and restore of the LOCAL operational test environment (operational test data design,
// phase 3). Called by scripts/ops-local.bat; the steps that need the API (the loader) are run by it.
//
//   node scripts/ops-data/ops.mjs wipe [--replace-unmarked]   empty database, roles re-granted, marked
//   node scripts/ops-data/ops.mjs backup                      save the finished database (pg_dump)
//   node scripts/ops-data/ops.mjs restore                     `fast`: bring the backup back
//   node scripts/ops-data/ops.mjs check [--fast]                      exit 3 when the database holds other data (the demo)
//   node scripts/ops-data/ops.mjs unlock                      clear a lock left by a crashed run
//
// For the first launch's database (scripts/pilot-local.bat, scripts/ops-data/PILOT.md):
//
//   node scripts/ops-data/ops.mjs check --pilot               exit 3 unless this is the pilot's database
//   node scripts/ops-data/ops.mjs check --before-pilot        check the admin's email and say what a build would delete
//   node scripts/ops-data/ops.mjs wipe --pilot --confirmed    save a copy, then empty database marked `pilot`
//   node scripts/ops-data/ops.mjs undo-pilot --confirmed      save a copy, then bring back what the pilot replaced
//
// The other commands never touch a database marked `pilot`, whatever they are given (exit 4).
//
// Every command runs the guards first (guard.mjs: local development only, local URLs, a test-mode
// Stripe key). `wipe` and `restore` touch only a database that carries the operational test marker
// or has no tables; a database with other data (the demo) needs --replace-unmarked, which the .bat
// passes only after you typed YES. The database is dropped and created through the Compose
// container as its superuser, then handed to the migration role again with bootstrap-dev.sql; the
// backup is a pg_dump -Fc inside the container, without owners but with the table grants, restored as the owner.
import { spawnSync } from 'node:child_process';
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  DB_MARKER_PILOT,
  DB_MARKER_SETTING,
  DB_MARKER_VALUE,
  ROOT,
  assertLocalDevelopment,
  assertStripeTestKey,
  loadDotEnv,
} from './guard.mjs';
import { acquireRun, beginReset, endReset, unlock } from './lock.mjs';
import { pilotAdminEmail } from './pilot-email.mjs';
import { STATE_DIR } from './state.mjs';

export const BACKUP_DIR = resolve(STATE_DIR, 'backup');
/** The copies taken before the pilot replaced a database, one directory each; never overwritten. */
export const PILOT_BACKUPS = resolve(ROOT, '.local/pilot-backups');
/** Sent to psql, not named: the copy mounted in a running container can be an older one. */
const BOOTSTRAP = resolve(ROOT, 'scripts/db/bootstrap-dev.sql');

/** The migrations of this checkout, in order: what a backup must match to be restored. */
export function migrationNames(root = ROOT) {
  const dir = resolve(root, 'prisma/migrations');
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(resolve(dir, entry.name, 'migration.sql')))
    .map((entry) => entry.name)
    .sort();
}

/** Null when the backup's migrations are this checkout's, else what differs (for the message). */
export function migrationMismatch(saved, current) {
  const missing = saved.filter((name) => !current.includes(name));
  const added = current.filter((name) => !saved.includes(name));
  if (missing.length === 0 && added.length === 0) return null;
  return `${added.length} migration(s) added and ${missing.length} removed since the backup`;
}

function compose(args, options = {}) {
  return spawnSync('docker', ['compose', ...args], { cwd: ROOT, ...options });
}

function psql(database, ...statements) {
  const args = [
    'exec',
    '-T',
    'postgres',
    'psql',
    '-U',
    'postgres',
    '-d',
    database,
    '-v',
    'ON_ERROR_STOP=1',
  ];
  for (const statement of statements) args.push('-c', statement);
  const run = compose(args, { stdio: 'inherit' });
  if (run.status !== 0) {
    throw new Error(
      'Could not run psql in the Compose database container (is `docker compose up -d` done?).',
    );
  }
}

function databaseName(url) {
  const name = decodeURIComponent(new URL(url).pathname.slice(1));
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`unsupported database name "${name}"`);
  return name;
}

/** Runs a query in the Compose database container as its superuser; the answer's lines. */
function query(database, sql) {
  const run = compose(
    [
      'exec',
      '-T',
      'postgres',
      'psql',
      '-U',
      'postgres',
      '-d',
      database,
      '-v',
      'ON_ERROR_STOP=1',
      '-At',
      '-c',
      sql,
    ],
    { encoding: 'utf8' },
  );
  if (run.status !== 0) {
    throw new Error(
      'Could not query the Compose database container (is `docker compose up -d` done?).',
    );
  }
  return run.stdout.split(/\r?\n/).filter(Boolean);
}

/**
 * The marker of the database and whether it has tables, read in the same container that a wipe
 * would drop in (never through the URL, which could name another server on a forwarded port).
 */
function inspect(name) {
  if (query('postgres', `SELECT 1 FROM pg_database WHERE datname = '${name}'`).length === 0) {
    return { exists: false, marker: null, tables: 0 };
  }
  const settings = query(
    name,
    `SELECT unnest(s.setconfig) FROM pg_catalog.pg_db_role_setting s
       JOIN pg_catalog.pg_database d ON d.oid = s.setdatabase
      WHERE d.datname = '${name}' AND s.setrole = 0`,
  );
  const prefix = `${DB_MARKER_SETTING}=`;
  const marker = settings.find((entry) => entry.startsWith(prefix))?.slice(prefix.length) ?? null;
  const tables = Number(
    query(name, `SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'`)[0],
  );
  return { exists: true, marker, tables };
}

function recreateDatabase(name) {
  psql(
    'postgres',
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${name}' AND pid <> pg_backend_pid()`,
    `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`,
    `CREATE DATABASE "${name}" OWNER mondapac_migrator`,
  );
}

function bootstrap(name) {
  const run = compose(
    ['exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-d', name, '-v', 'ON_ERROR_STOP=1', '-q'],
    { input: readFileSync(BOOTSTRAP), stdio: ['pipe', 'inherit', 'inherit'] },
  );
  if (run.status !== 0) throw new Error('bootstrap-dev.sql failed');
}

function flushRedis() {
  const run = compose(['exec', '-T', 'redis', 'redis-cli', 'FLUSHALL'], { stdio: 'inherit' });
  if (run.status !== 0)
    throw new Error('could not empty Redis (queues and sessions of the old data)');
}

function clearLoaderState() {
  if (!existsSync(STATE_DIR)) return;
  for (const file of readdirSync(STATE_DIR)) {
    if (file.endsWith('.json') && file !== 'lock.json') rmSync(resolve(STATE_DIR, file));
  }
}

function markDatabase(...flags) {
  const script = resolve(ROOT, 'scripts/ops-data/mark-database.mjs');
  const run = spawnSync(process.execPath, [script, ...flags], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (run.status !== 0) throw new Error('marking the database failed');
}

/** What the database is, for the decision below: `none`, `ops`, `pilot` or `other`. */
export function kindOf(state) {
  if (!state.exists) return 'none';
  if (state.marker === DB_MARKER_PILOT) return 'pilot';
  if (state.marker === DB_MARKER_VALUE) return 'ops';
  return state.tables > 0 ? 'other' : 'none';
}

/**
 * Whether a command may go on with a database of this kind: null, or the exit code to stop with
 * (3: it holds other data, 4: it is the pilot's, which only the pilot commands touch).
 */
export function refusalOf(kind, { pilot, replaceUnmarked }) {
  if (pilot) return kind === 'pilot' ? null : 3;
  if (kind === 'pilot') return 4;
  return kind === 'other' && !replaceUnmarked ? 3 : null;
}

/** A pg_dump of the database into `file`, readable by pg_restore, or throws and leaves no file. */
function dumpDatabase(name, file) {
  const out = openSync(file, 'w');
  let run;
  try {
    run = compose(
      [
        'exec',
        '-T',
        'postgres',
        'pg_dump',
        '-U',
        'mondapac_migrator',
        '-d',
        name,
        '-Fc',
        '--no-owner',
      ],
      { stdio: ['ignore', out, 'inherit'] },
    );
  } finally {
    closeSync(out);
  }
  if (run.status !== 0) {
    rmSync(file, { force: true });
    throw new Error('pg_dump failed');
  }
}

/** Fills the (new, bootstrapped) database from a dump. */
function restoreDump(name, file) {
  const input = openSync(file, 'r');
  let run;
  try {
    run = compose(
      [
        'exec',
        '-T',
        'postgres',
        'pg_restore',
        '-U',
        'mondapac_migrator',
        '-d',
        name,
        '--no-owner',
        '--exit-on-error',
      ],
      { stdio: [input, 'inherit', 'inherit'] },
    );
  } finally {
    closeSync(input);
  }
  return run.status === 0;
}

/** The loader's state files, which belong to the data (the admin's authenticator secret). */
function loaderStates() {
  if (!existsSync(STATE_DIR)) return [];
  return readdirSync(STATE_DIR).filter((f) => f.endsWith('.json') && f !== 'lock.json');
}

/**
 * Saves the database and the loader's state in a new directory of {@link PILOT_BACKUPS}. The dump
 * is read back (its table of contents) before anything is dropped.
 */
function saveBeforePilot(name, kind) {
  const directory = resolve(PILOT_BACKUPS, new Date().toISOString().replace(/[:.]/g, '-'));
  mkdirSync(resolve(directory, 'state'), { recursive: true });
  const dumpFile = resolve(directory, 'mondapac.dump');
  dumpDatabase(name, dumpFile);
  const input = openSync(dumpFile, 'r');
  let list;
  try {
    list = compose(['exec', '-T', 'postgres', 'pg_restore', '--list'], {
      stdio: [input, 'pipe', 'inherit'],
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  } finally {
    closeSync(input);
  }
  if (list.status !== 0 || !list.stdout.includes('TABLE DATA'))
    throw new Error('the copy of the current data could not be read back; nothing was deleted');
  const states = loaderStates();
  for (const file of states)
    copyFileSync(resolve(STATE_DIR, file), resolve(directory, 'state', file));
  const meta = { createdAt: new Date().toISOString(), database: name, kind, states };
  writeFileSync(resolve(directory, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
  console.log(`Saved a copy of the current data in ${directory}`);
}

/** The newest copy of data that was not the pilot's own, or throws. */
export function newestReplaced(directory = PILOT_BACKUPS) {
  const copies = existsSync(directory) ? readdirSync(directory).sort().reverse() : [];
  for (const copy of copies) {
    const file = resolve(directory, copy, 'meta.json');
    if (!existsSync(file)) continue;
    const meta = JSON.parse(readFileSync(file, 'utf8'));
    if (meta.kind !== 'pilot') return { directory: resolve(directory, copy), meta };
  }
  throw new Error(`There is no copy of the data from before the pilot in ${directory}.`);
}

const KIND_WORDS = {
  none: 'nothing yet',
  ops: 'the operational test data (scripts\\ops-local.bat)',
  pilot: "an earlier build of the pilot's data",
  other: 'other data, for example the demo or data entered by hand',
};

/** The accounts, products and orders a pilot build would delete, by a name a person reads. */
function contentsOf(name) {
  const tables = {
    accounts: 'identity.accounts',
    products: 'catalog.products',
    orders: 'ordering.orders',
  };
  return Object.entries(tables).map(([label, table]) => {
    const [found] = query(name, `SELECT to_regclass('${table}') IS NOT NULL`);
    return {
      label,
      count: found === 't' ? Number(query(name, `SELECT count(*) FROM ${table}`)[0]) : 0,
    };
  });
}

/** `check --before-pilot`: the email is valid, and what a build would delete. Changes nothing. */
function describeBeforePilot(name) {
  pilotAdminEmail(process.env.PILOT_ADMIN_EMAIL);
  const state = inspect(name);
  console.log(`The database "${name}" holds ${KIND_WORDS[kindOf(state)]}.`);
  if (state.tables === 0) return;
  const counts = contentsOf(name).map(({ label, count }) => `${count} ${label}`);
  console.log(`A build deletes all of it, among it: ${counts.join(', ')}.`);
}

/** `wipe --pilot` and `undo-pilot`: a copy first, always; then the database is replaced. */
function pilotCommand(command, name, confirmed) {
  const state = inspect(name);
  const kind = kindOf(state);
  if (!confirmed)
    throw new Error(
      'Nothing was changed: run scripts\\pilot-local.bat, which asks you to confirm.',
    );
  if (command === 'wipe') pilotAdminEmail(process.env.PILOT_ADMIN_EMAIL);
  if (command === 'undo-pilot' && kind !== 'pilot')
    throw new Error(`The database "${name}" is not the pilot's; there is nothing to undo.`);
  const replaced = command === 'undo-pilot' ? newestReplaced() : null;
  // Refuses while a loader, a refresh or a reset runs; given back when this process ends.
  acquireRun(STATE_DIR, `${command} of the pilot database`);
  // A build that stopped before the migrations left no table, so there is nothing to copy.
  if (state.tables > 0) saveBeforePilot(name, kind);
  recreateDatabase(name);
  bootstrap(name);
  if (replaced === null) {
    markDatabase('--pilot');
  } else {
    if (!restoreDump(name, resolve(replaced.directory, 'mondapac.dump')))
      throw new Error(`pg_restore failed; the copy is still in ${replaced.directory}`);
    bootstrap(name);
    // The marker is a setting of the database, which a dump does not hold.
    if (replaced.meta.kind === 'ops') markDatabase();
  }
  flushRedis();
  clearLoaderState();
  if (replaced === null) {
    console.log(`Database ${name} is empty and marked as the pilot's.`);
    return;
  }
  mkdirSync(STATE_DIR, { recursive: true });
  for (const file of replaced.meta.states)
    copyFileSync(resolve(replaced.directory, 'state', file), resolve(STATE_DIR, file));
  console.log(`Brought back the data saved on ${replaced.meta.createdAt}.`);
}

/** The backup's meta, or throws when there is none or it is not this code's. */
function readBackup() {
  const metaFile = resolve(BACKUP_DIR, 'meta.json');
  if (!existsSync(metaFile) || !existsSync(resolve(BACKUP_DIR, 'mondapac.dump'))) {
    throw new Error('There is no backup yet. Run a full reset first: scripts\\ops-local.bat reset');
  }
  const meta = JSON.parse(readFileSync(metaFile, 'utf8'));
  const mismatch = migrationMismatch(meta.migrations, migrationNames());
  if (mismatch) {
    throw new Error(
      `The backup does not match this code (${mismatch}). Run a full reset: scripts\\ops-local.bat reset`,
    );
  }
  return meta;
}

async function main() {
  const command = process.argv[2];
  const { values } = parseArgs({
    args: process.argv.slice(3),
    options: {
      'replace-unmarked': { type: 'boolean', default: false },
      // check --fast: also check that a backup exists and matches this code (before windows close)
      fast: { type: 'boolean', default: false },
      pilot: { type: 'boolean', default: false },
      'before-pilot': { type: 'boolean', default: false },
      confirmed: { type: 'boolean', default: false },
    },
  });
  if (!['wipe', 'backup', 'restore', 'check', 'unlock', 'undo-pilot'].includes(command)) {
    console.error(
      'usage: node scripts/ops-data/ops.mjs wipe|backup|restore|check|unlock|undo-pilot',
    );
    process.exit(2);
  }
  if (command === 'unlock') {
    unlock(STATE_DIR);
    console.log('Lock cleared.');
    return;
  }

  loadDotEnv();
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error('MIGRATION_DATABASE_URL is not set (copy .env.example to .env).');
  assertLocalDevelopment({
    urls: {
      MIGRATION_DATABASE_URL: url,
      ...(process.env.DATABASE_URL ? { DATABASE_URL: process.env.DATABASE_URL } : {}),
    },
  });
  assertStripeTestKey(process.env.STRIPE_SECRET_KEY);
  const name = databaseName(url);

  if (command === 'check' && values['before-pilot']) {
    describeBeforePilot(name);
    return;
  }

  if (command === 'undo-pilot' || (command === 'wipe' && values.pilot)) {
    pilotCommand(command, name, values.confirmed);
    return;
  }

  if (command === 'wipe' || command === 'restore' || command === 'check') {
    const refusal = refusalOf(kindOf(inspect(name)), {
      pilot: values.pilot,
      replaceUnmarked: values['replace-unmarked'],
    });
    if (refusal !== null && values.pilot) {
      console.error(
        `The database "${name}" is not the pilot's. Build it first: scripts\\pilot-local.bat build`,
      );
      process.exit(refusal);
    }
    if (refusal === 4) {
      console.error(
        [
          `The database "${name}" holds the pilot launch's data. Nothing was changed: the operational`,
          'test commands never touch it. To start it:   scripts\\pilot-local.bat',
          'To bring back the data it replaced:          scripts\\pilot-local.bat undo',
        ].join('\n'),
      );
      process.exit(4);
    }
    if (refusal === 3) {
      console.error(
        [
          `The database "${name}" holds other data (probably the demo's, from scripts\\demo-local.bat)`,
          'and is not marked as an operational test database. Nothing was changed.',
          'The operational test data uses this same database. To switch to it, run',
          '  scripts\\ops-local.bat reset',
          'which DELETES everything in it and builds the operational test data (it asks you to type YES first).',
          'To keep a copy of the current data first (in cmd; PowerShell would corrupt the file):',
          `  docker compose exec -T postgres pg_dump -U postgres -d ${name} -Fc > .local\\${name}-before-ops.dump`,
        ].join('\n'),
      );
      process.exit(3);
    }
    if (command === 'check') {
      if (values.fast) readBackup();
      return;
    }
  }

  if (command === 'wipe') {
    beginReset(STATE_DIR, 'reset');
    recreateDatabase(name);
    bootstrap(name);
    // Marked while still empty: dev-local.bat runs the migrations before its own check, and a
    // database with tables and no marker is refused there as someone else's data.
    markDatabase();
    flushRedis();
    clearLoaderState();
    console.log(
      `Database ${name} is empty and marked. Next: pnpm db:migrate, the loader, then backup.`,
    );
    return;
  }

  if (command === 'backup') {
    const state = inspect(name);
    if (state.marker !== DB_MARKER_VALUE) {
      throw new Error('the database has no operational test marker; nothing to back up');
    }
    mkdirSync(BACKUP_DIR, { recursive: true });
    const dumpFile = resolve(BACKUP_DIR, 'mondapac.dump');
    // Written beside the old backup and renamed last, so a failed dump never costs the good one.
    const tmpDump = `${dumpFile}.tmp`;
    dumpDatabase(name, tmpDump);
    // The loader's state goes with the data: it holds the admin's authenticator secret.
    const states = loaderStates();
    mkdirSync(resolve(BACKUP_DIR, 'state'), { recursive: true });
    for (const file of states)
      copyFileSync(resolve(STATE_DIR, file), resolve(BACKUP_DIR, 'state', file));
    const tmpMeta = resolve(BACKUP_DIR, 'meta.json.tmp');
    writeFileSync(
      tmpMeta,
      `${JSON.stringify({ createdAt: new Date().toISOString(), database: name, migrations: migrationNames(), states }, null, 2)}\n`,
    );
    renameSync(tmpDump, dumpFile);
    renameSync(tmpMeta, resolve(BACKUP_DIR, 'meta.json'));
    endReset(STATE_DIR);
    console.log(`Backup saved in .local/ops-data/backup (${states.length} loader state file(s)).`);
    return;
  }

  // restore (the `fast` mode)
  const meta = readBackup();
  const dumpFile = resolve(BACKUP_DIR, 'mondapac.dump');
  beginReset(STATE_DIR, 'fast restore');
  recreateDatabase(name);
  bootstrap(name);
  if (!restoreDump(name, dumpFile))
    throw new Error('pg_restore failed; run a full reset: scripts\\ops-local.bat reset');
  bootstrap(name);
  markDatabase();
  flushRedis();
  clearLoaderState();
  mkdirSync(STATE_DIR, { recursive: true });
  for (const file of meta.states)
    copyFileSync(resolve(BACKUP_DIR, 'state', file), resolve(STATE_DIR, file));
  endReset(STATE_DIR);
  console.log(`Restored the backup of ${meta.createdAt}.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
