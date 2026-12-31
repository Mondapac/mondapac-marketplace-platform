// The backup container (docker-compose.backup.yml). WAL-G does the copying; this program decides when,
// checks the result, and says how it stands.
//
//   backup run                     the service: sends every finished piece of the change log (WAL) at once,
//                                  makes a full backup each night and a restore drill each month
//   backup now | backup drill      asks the running service for one now
//   backup status                  how it stands
//   backup list                    what is stored
//   backup restore --to <moment>   rebuilds the database in the EMPTY folder /var/lib/postgresql/data
//          (or --latest) [--system <id>]
//
// It writes one JSON object a line. `backup.healthy` comes every five minutes while everything is in
// order, and only then: the alarm outside this server waits for its absence, so a server that is off, a
// stopped container and a failing backup all ring. Nothing here deletes from the storage; its rules do.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import { dueJob, isWalName, parseMoment, pickBackup, problems } from './plan.mjs';

const STATE_DIR = '/state';
const STATE_FILE = `${STATE_DIR}/state.json`;
const DRILL_DIR = `${STATE_DIR}/drill`;
const SPOOL = '/var/run/postgresql/wal-spool';
const DATA_DIR = '/var/lib/postgresql/data';
const DATABASE = 'mondapac';
const MINUTE = 60_000;
const HEALTH_EVERY = 5 * MINUTE;

const need = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};
const say = (msg, fields = {}) =>
  console.log(JSON.stringify({ time: new Date().toISOString(), msg, ...fields }));

// --- Running other programs

const children = new Set();

/** Runs a program to its end. Answers its output; throws with the last words of its error output. */
function run(command, args, { env = {}, timeout = MINUTE } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout,
      killSignal: 'SIGKILL',
    });
    children.add(child);
    let out = '';
    let err = '';
    child.stdout.on('data', (text) => (out += text));
    child.stderr.on('data', (text) => (err = (err + text).slice(-2000)));
    child.on('error', reject);
    child.on('close', (code, signal) => {
      children.delete(child);
      if (code === 0) resolve(out);
      else {
        const why = signal ? `stopped by ${signal}` : `ended with ${code}`;
        const last = err.trim().split('\n').at(-1).slice(-400);
        reject(new Error(`${command} ${args[0]} ${why}: ${last}`));
      }
    });
  });
}

const psql = async (sql, { host = '/var/run/postgresql', database = DATABASE } = {}) =>
  (
    await run(
      'psql',
      ['-X', '-h', host, '-U', 'postgres', '-d', database, '-v', 'ON_ERROR_STOP=1', '-Atc', sql],
      {
        env: { PGCONNECT_TIMEOUT: '10' },
        timeout: 5 * MINUTE,
      },
    )
  ).trim();

// --- The storage

const root = () => `s3://${need('BACKUP_S3_BUCKET')}/database`;

/** WAL-G's settings. Each database cluster has its own folder, so a new, empty one never meets the files of
 *  an older one. */
function storage(systemId) {
  const endpoint = process.env.BACKUP_S3_ENDPOINT;
  return {
    WALG_S3_PREFIX: systemId ? `${root()}/${systemId}` : root(),
    AWS_REGION: need('BACKUP_S3_REGION'),
    AWS_ACCESS_KEY_ID: need('BACKUP_S3_ACCESS_KEY_ID'),
    AWS_SECRET_ACCESS_KEY: need('BACKUP_S3_SECRET_ACCESS_KEY'),
    ...(endpoint ? { AWS_ENDPOINT: endpoint, AWS_S3_FORCE_PATH_STYLE: 'true' } : {}),
    WALG_COMPRESSION_METHOD: 'zstd',
    // A piece that is stored already is never replaced by a different one.
    WALG_PREVENT_WAL_OVERWRITE: 'true',
    WALG_UPLOAD_CONCURRENCY: '2',
    WALG_DOWNLOAD_CONCURRENCY: '2',
    PGHOST: '/var/run/postgresql',
    PGUSER: 'postgres',
    PGDATABASE: DATABASE,
  };
}

const walg = (systemId, args, timeout, env = {}) =>
  run('wal-g', args, { env: { ...storage(systemId), ...env }, timeout });

async function backups(systemId) {
  const text = await walg(systemId, ['backup-list', '--detail', '--json'], 5 * MINUTE);
  return text.trim() ? (JSON.parse(text) ?? []) : [];
}

async function systems() {
  const lines = await walg(null, ['st', 'ls'], 5 * MINUTE);
  return [...new Set(lines.match(/\b\d{15,20}(?=\/)/g) ?? [])];
}

// --- What this container remembers

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return {};
    throw error;
  }
}
function saveState(change) {
  const state = { ...readState(), ...change };
  fs.writeFileSync(`${STATE_FILE}.tmp`, JSON.stringify(state, null, 2));
  fs.renameSync(`${STATE_FILE}.tmp`, STATE_FILE);
  return state;
}

// --- Sending the change log

function unsent() {
  try {
    return fs.readdirSync(SPOOL).filter(isWalName).sort();
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function send(systemId) {
  for (const name of unsent()) {
    const file = path.join(SPOOL, name);
    // One at a time: with more, WAL-G looks for PostgreSQL's own list of files, which is not here.
    await walg(systemId, ['wal-push', file], 5 * MINUTE, { WALG_UPLOAD_CONCURRENCY: '1' });
    fs.unlinkSync(file);
  }
}

// --- The jobs

async function fullBackup(systemId) {
  const startedAt = new Date().toISOString();
  // The name makes sure that the backup found below is this one.
  const id = randomUUID();
  await walg(
    systemId,
    ['backup-push', '--wait-for-archive', '--add-user-data', JSON.stringify({ id })],
    6 * 60 * MINUTE,
  );
  const made = (await backups(systemId)).find((backup) => backup.user_data?.id === id);
  if (!made) throw new Error('the storage does not list the backup that was just made');
  return {
    name: made.backup_name,
    startedAt,
    finishedAt: new Date().toISOString(),
    bytes: made.compressed_size,
  };
}

/** Starts a database on `dir` that reads the change log up to `to` (or its end) and answers when it is open
 *  for writing. It listens on no network, and never archives. */
async function recover(systemId, dir, socketDir, to) {
  fs.writeFileSync(path.join(dir, 'recovery.signal'), '');
  const settings = {
    listen_addresses: '',
    unix_socket_directories: socketDir,
    archive_mode: 'off',
    restore_command: 'wal-g wal-fetch %f %p',
    recovery_target_timeline: 'latest',
    ...(to
      ? {
          // Not `Z`: PostgreSQL reads this before it knows any name of a time zone.
          recovery_target_time: new Date(to).toISOString().replace('T', ' ').replace('Z', '+00'),
          recovery_target_action: 'promote',
        }
      : {}),
  };
  const server = spawn(
    'postgres',
    ['-D', dir, ...Object.entries(settings).flatMap(([name, value]) => ['-c', `${name}=${value}`])],
    { env: { ...process.env, ...storage(systemId) }, stdio: ['ignore', 'ignore', 'pipe'] },
  );
  children.add(server);
  let log = '';
  server.stderr.on('data', (text) => (log = (log + text).slice(-4000)));
  const ended = new Promise((resolve) =>
    server.on('close', () => {
      children.delete(server);
      resolve();
    }),
  );
  const stop = async () => {
    server.kill('SIGINT');
    await ended;
  };
  for (;;) {
    if (server.exitCode !== null || server.signalCode !== null) {
      const fatal = log.split('\n').filter((line) => /FATAL|PANIC/.test(line));
      throw new Error(`the restored database stopped: ${fatal.at(-1) ?? log.slice(-300)}`);
    }
    const open = await psql('select not pg_is_in_recovery()', {
      host: socketDir,
      database: 'postgres',
    }).catch(() => 'f');
    if (open === 't') return { stop };
    await sleep(500);
  }
}

/** Facts of a restored database, and an error when it is not whole. */
async function inspect(host) {
  // Reads every table and index and compares them with each other.
  await run(
    'pg_amcheck',
    [
      '-h',
      host,
      '-U',
      'postgres',
      '-d',
      DATABASE,
      '--install-missing',
      '--heapallindexed',
      '--no-strict-names',
    ],
    { timeout: 3 * 60 * MINUTE },
  );
  const [migrations, tables, bytes, lastChange] = (
    await psql(
      `select (select count(*) from public._prisma_migrations where finished_at is not null),
              (select count(*) from pg_stat_user_tables), pg_database_size(current_database()),
              to_char(pg_last_xact_replay_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
      { host },
    )
  ).split('|');
  if (!(Number(migrations) > 0)) throw new Error('the restored database has no migrations');
  return {
    migrations: Number(migrations),
    tables: Number(tables),
    bytes: Number(bytes),
    lastChange,
  };
}

async function fetchBackup(systemId, dir, name) {
  await walg(systemId, ['backup-fetch', dir, name], 6 * 60 * MINUTE);
  fs.chmodSync(dir, 0o700);
}

/** Restores the newest backup beside the live database, with every change up to now, and checks it. */
async function drill(systemId) {
  const started = Date.now();
  fs.rmSync(DRILL_DIR, { recursive: true, force: true });
  try {
    const size = Number(await psql('select sum(pg_database_size(oid)) from pg_database'));
    const disk = fs.statfsSync(STATE_DIR);
    if (disk.bavail * disk.bsize < size * 1.5 + 2 ** 30)
      throw new Error(
        'not enough free disk space for a drill (needs 1.5 times the database and 1 GB)',
      );
    // A mark in the change log. The restored database must hold it, or changes got lost on the way.
    const mark = await psql(
      `begin; select 'mark', pg_logical_emit_message(true, 'mondapac.backup', 'drill'); commit;
       select to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
       select pg_walfile_name(pg_switch_wal())`,
    );
    const [markedAt, segment] = mark.split('\n').slice(-2);
    await stored(systemId, segment);
    const from = pickBackup(await backups(systemId));
    if (!from) throw new Error('there is no backup to restore');
    fs.mkdirSync(DRILL_DIR, { mode: 0o700 });
    const data = path.join(DRILL_DIR, 'data');
    await fetchBackup(systemId, data, from.backup_name);
    const server = await recover(systemId, data, DRILL_DIR);
    let facts;
    try {
      facts = await inspect(DRILL_DIR);
    } finally {
      await server.stop();
    }
    if (Date.parse(markedAt) - Date.parse(facts.lastChange) > 2000)
      throw new Error(`the restored database ends at ${facts.lastChange}, before ${markedAt}`);
    return {
      at: new Date().toISOString(),
      backup: from.backup_name,
      seconds: Math.round((Date.now() - started) / 1000),
      ...facts,
    };
  } finally {
    fs.rmSync(DRILL_DIR, { recursive: true, force: true });
  }
}

/** Waits until the sending loop has stored this piece of the change log. */
async function stored(systemId, segment) {
  const until = Date.now() + 10 * MINUTE;
  while (Date.now() < until) {
    const found = await walg(systemId, ['wal-fetch', segment, '/tmp/drill-segment'], MINUTE).then(
      () => true,
      () => false,
    );
    fs.rmSync('/tmp/drill-segment', { force: true });
    if (found) return;
    await sleep(2000);
  }
  throw new Error('the newest changes were not stored within ten minutes');
}

// --- The service

async function look(systemId) {
  const oldest = unsent().map(
    (name) => fs.statSync(path.join(SPOOL, name), { throwIfNoEntry: false })?.mtimeMs,
  );
  const seen = {
    oldestUnsent: oldest.filter(Boolean).sort((a, b) => a - b)[0] ?? null,
    database: null,
  };
  try {
    const [id, archiveMode, waiting] = (
      await psql(
        `select (select system_identifier from pg_control_system()), current_setting('archive_mode'),
                (select count(*) from pg_ls_archive_statusdir()
                  where name like '%.ready' and modification < now() - interval '15 minutes')`,
      )
    ).split('|');
    // Another database than the one this program started with: start again, with that one's folder.
    if (id !== systemId)
      throw Object.assign(new Error('the database was replaced'), { fatal: true });
    seen.database = { archiveMode, waiting: Number(waiting) };
  } catch (error) {
    if (error.fatal) throw error;
    say('backup.database-not-reached', { error: error.message });
  }
  return seen;
}

function takeRequests() {
  return ['backup', 'drill'].filter((kind) => {
    const file = `${STATE_DIR}/ask-${kind}`;
    if (!fs.existsSync(file)) return false;
    fs.rmSync(file);
    return true;
  });
}

async function service() {
  const hour = Number(process.env.BACKUP_HOUR_UTC || '16');
  if (!Number.isInteger(hour) || hour < 0 || hour > 23)
    throw new Error('BACKUP_HOUR_UTC is 0 to 23');
  storage(null);
  fs.rmSync(DRILL_DIR, { recursive: true, force: true });
  let systemId;
  while (!systemId) {
    systemId = await psql('select system_identifier from pg_control_system()').catch(
      async (error) => {
        say('backup.waiting-for-database', { error: error.message });
        await sleep(10_000);
      },
    );
  }
  // What is remembered of another database says nothing about this one.
  if (readState().systemId !== systemId) {
    fs.rmSync(STATE_FILE, { force: true });
    saveState({ systemId });
  }
  say('service.started', { systemId, hourUtc: hour });

  const jobs = { backup: fullBackup, drill };
  let job = null;
  const start = (kind) => {
    say(`${kind}.started`);
    job = jobs[kind](systemId)
      .then((result) => {
        const state = readState();
        saveState({
          [kind]: result,
          failed: { ...state.failed, [kind]: undefined },
          ...(kind === 'backup' && !state.firstBackupAt
            ? { firstBackupAt: result.finishedAt }
            : {}),
        });
        say(`${kind}.finished`, result);
      })
      .catch((error) => {
        const failure = { at: new Date().toISOString(), error: error.message };
        saveState({ failed: { ...readState().failed, [kind]: failure } });
        say(`${kind}.failed`, failure);
      })
      .finally(() => {
        job = null;
        nextHealth = 0;
      });
  };

  let nextHealth = 0;
  const health = async () => {
    for (;;) {
      if (Date.now() >= nextHealth) {
        nextHealth = Date.now() + HEALTH_EVERY;
        const found = problems(readState(), Date.now(), await look(systemId));
        saveState({ health: { at: new Date().toISOString(), problems: found } });
        if (found.length === 0) say('backup.healthy');
        else say('backup.unhealthy', { problems: found });
      }
      if (!job) {
        const kind = dueJob(readState(), Date.now(), hour, takeRequests());
        if (kind) start(kind);
      }
      await sleep(1000);
    }
  };
  const sending = async () => {
    for (;;) {
      try {
        await send(systemId);
        await sleep(1000);
      } catch (error) {
        say('backup.sending-failed', { error: error.message });
        await sleep(15_000);
      }
    }
  };
  await Promise.all([health(), sending()]);
}

// --- What a person starts

async function restore(args) {
  const { values } = parseArgs({
    args,
    options: { to: { type: 'string' }, latest: { type: 'boolean' }, system: { type: 'string' } },
  });
  if (!values.to === !values.latest) throw new Error('say either --to <moment> or --latest');
  const to = values.to ? parseMoment(values.to) : undefined;
  if (to > Date.now()) throw new Error('that moment has not come yet');
  if (fs.readdirSync(DATA_DIR).length > 0)
    throw new Error(
      'the database folder is not empty, and a restore never writes over a database. Set POSTGRES_DATA_VOLUME in .env.production to a new name first',
    );
  const known = await systems();
  const systemId = values.system ?? (known.length === 1 ? known[0] : undefined);
  if (!systemId || !known.includes(systemId))
    throw new Error(
      `name one database with --system: ${known.join(', ') || 'the storage has none'}`,
    );
  const from = pickBackup(await backups(systemId), to);
  if (!from) throw new Error('there is no backup from before that moment');
  say('restore.started', { systemId, backup: from.backup_name, to: values.to ?? 'latest' });
  try {
    await fetchBackup(systemId, DATA_DIR, from.backup_name);
    const server = await recover(systemId, DATA_DIR, '/tmp', to);
    let facts;
    try {
      facts = await inspect('/tmp');
    } finally {
      await server.stop();
    }
    say('restore.finished', facts);
  } catch (error) {
    // A half restored folder must never be started by mistake.
    for (const name of fs.readdirSync(DATA_DIR))
      fs.rmSync(path.join(DATA_DIR, name), { recursive: true, force: true });
    throw error;
  }
}

async function list() {
  for (const systemId of await systems()) {
    console.log(`database ${systemId}`);
    for (const backup of await backups(systemId))
      console.log(
        `  ${backup.finish_time}  ${backup.backup_name}  ${Math.ceil(backup.compressed_size / 2 ** 20)} MB`,
      );
  }
}

function ask(kind) {
  fs.writeFileSync(`${STATE_DIR}/ask-${kind}`, '');
  console.log('Asked. Follow it with: docker compose logs -f backup');
}

/** Of the container: the last look was not long ago and found nothing. */
function healthcheck() {
  const { health } = readState();
  const fresh = health && Date.now() - Date.parse(health.at) < 3 * HEALTH_EVERY;
  if (!fresh || health.problems.length > 0) {
    console.log(health ? health.problems.join(', ') || 'no news' : 'not started yet');
    process.exitCode = 1;
  }
}

for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, () => {
    for (const child of children) child.kill('SIGKILL');
    process.exit(0);
  });

const [command, ...rest] = process.argv.slice(2);
const commands = {
  run: service,
  now: () => ask('backup'),
  drill: () => ask('drill'),
  status: () => console.log(JSON.stringify(readState(), null, 2)),
  list,
  restore: () => restore(rest),
  healthcheck,
};
try {
  if (!commands[command]) throw new Error(`use one of: ${Object.keys(commands).join(', ')}`);
  await commands[command]();
} catch (error) {
  say('program.stopped', { error: error.message });
  process.exit(1);
}
