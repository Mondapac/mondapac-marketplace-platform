// The backup container (docker-compose.backup.yml). WAL-G does the copying; this program decides when,
// checks the result, and says how it stands.
//
//   backup run                     the service: sends every finished piece of the change log (WAL) at once,
//                                  makes a full backup each night and a restore drill each month
//   backup now | backup drill      asks the running service for one now
//   backup flush                   waits until every change that was handed over is stored
//   backup status [--database <name>]   how it stands
//   backup list                    what is stored
//   backup restore --to <moment>   rebuilds the database in the EMPTY folder /var/lib/postgresql/data
//          (or --latest) [--database <name>]
//
// Each database has a name of its own in the storage, and a restored one gets a new name (archive-wal.sh).
//
// It writes one JSON object a line. `backup.healthy` comes every five minutes while everything is in
// order, and only then: the alarm outside this server waits for its absence, so a server that is off, a
// stopped container and a failing backup all ring. Nothing here deletes from the storage; its rules do.
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import {
  dueJob,
  holdsMark,
  isDatabaseName,
  isWalName,
  leavesGap,
  parseMoment,
  pickBackup,
  problems,
  runId,
} from './plan.mjs';

const STATE_DIR = '/state';
const CURRENT = `${STATE_DIR}/current`;
const DRILL_DIR = `${STATE_DIR}/drill`;
const SPOOL = '/var/run/postgresql/wal-spool';
const DATA_DIR = '/var/lib/postgresql/data';
const NAME_FILE = 'mondapac_backup_name';
const DATABASE = 'mondapac';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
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

/** The owner of the platform's tables. What a table can start, such as a trigger, must never run as the
 *  superuser: every statement that touches a table of the platform goes in as this one. */
const OWNER = 'mondapac_migrator';

const psql = async (
  sql,
  { host = '/var/run/postgresql', database = DATABASE, user = 'postgres' } = {},
) =>
  (
    await run(
      'psql',
      ['-X', '-h', host, '-U', user, '-d', database, '-v', 'ON_ERROR_STOP=1', '-Atc', sql],
      {
        // The second one: a doubled quote is all that a text needs, whatever the database is set to.
        env: { PGCONNECT_TIMEOUT: '10', PGOPTIONS: '-c standard_conforming_strings=on' },
        timeout: 5 * MINUTE,
      },
    )
  ).trim();

// --- The storage

const root = () => `s3://${need('BACKUP_S3_BUCKET')}/database`;

/** WAL-G's settings for one database, or for the folder above all of them. */
function storage(name) {
  const endpoint = process.env.BACKUP_S3_ENDPOINT;
  return {
    WALG_S3_PREFIX: name ? `${root()}/${name}` : root(),
    AWS_REGION: need('BACKUP_S3_REGION'),
    AWS_ACCESS_KEY_ID: need('BACKUP_S3_ACCESS_KEY_ID'),
    AWS_SECRET_ACCESS_KEY: need('BACKUP_S3_SECRET_ACCESS_KEY'),
    ...(endpoint ? { AWS_ENDPOINT: endpoint, AWS_S3_FORCE_PATH_STYLE: 'true' } : {}),
    // The bucket keeps versions, but this key may only see the newest.
    S3_ENABLE_VERSIONING: 'disabled',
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

const walg = (database, args, timeout, env = {}) =>
  run('wal-g', args, { env: { ...storage(database), ...env }, timeout });

async function backups(database) {
  const text = await walg(database, ['backup-list', '--detail', '--json'], 5 * MINUTE);
  return text.trim() ? (JSON.parse(text) ?? []) : [];
}

async function databases() {
  const lines = await walg(null, ['st', 'ls'], 5 * MINUTE);
  return [...new Set(lines.match(/\d{8}T\d{6}Z-[0-9a-f]{8}/g) ?? [])].sort();
}

// --- What this container remembers, one file for each database

const stateFile = (name) => `${STATE_DIR}/${name}.json`;
const current = () => (fs.existsSync(CURRENT) ? fs.readFileSync(CURRENT, 'utf8').trim() : null);

function readState(name) {
  try {
    return JSON.parse(fs.readFileSync(stateFile(name), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return {};
    throw error;
  }
}
function saveState(name, change) {
  const text = JSON.stringify({ ...readState(name), ...change }, null, 2);
  fs.writeFileSync(`${stateFile(name)}.tmp`, text);
  fs.renameSync(`${stateFile(name)}.tmp`, stateFile(name));
}

// --- Sending the change log

const entries = (folder, wanted) => {
  try {
    return fs.readdirSync(folder).filter(wanted).sort();
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
};
const unsent = () =>
  entries(SPOOL, isDatabaseName).flatMap((database) =>
    entries(path.join(SPOOL, database), isWalName).map((name) => ({ database, name })),
  );

/** Each piece goes to the database it came from, also when another one runs by now, or none. When one
 *  database cannot be sent, the others still are. */
async function send() {
  const failed = new Set();
  for (const { database, name } of unsent()) {
    if (failed.has(database)) continue;
    const file = path.join(SPOOL, database, name);
    try {
      // One at a time: with more, WAL-G looks for PostgreSQL's own list of files, which is not here.
      await walg(database, ['wal-push', file], 5 * MINUTE, { WALG_UPLOAD_CONCURRENCY: '1' });
      const { lastSent } = readState(database);
      if (leavesGap(lastSent, name)) {
        say('backup.changes-missing', { after: lastSent, before: name });
        saveState(database, { gapAt: new Date().toISOString() });
      }
      if (/^[0-9A-F]{24}$/.test(name) && !(name <= lastSent))
        saveState(database, { lastSent: name });
      fs.unlinkSync(file);
    } catch (error) {
      failed.add(database);
      say('backup.sending-failed', { database, error: error.message });
    }
  }
  return failed.size === 0;
}

/** The last checkpoint of the audit log's chain in each Market. Kept outside the database, it shows after a
 *  restore which rows of the audit log are gone. */
async function auditHeads() {
  if ((await psql("select to_regclass('platform.audit_chain_checkpoint') is null")) === 't')
    return [];
  return JSON.parse(
    await psql(
      `select coalesce(json_agg(json_build_object('market', market_id, 'epoch', epoch,
        'chainSeq', chain_seq::text, 'chainHash', encode(chain_hash, 'hex')) order by market_id), '[]')
      from (select distinct on (market_id) * from platform.audit_chain_checkpoint
        order by market_id, epoch desc, chain_seq desc) as last`,
      { user: OWNER },
    ),
  );
}

// --- What the admin panel shows (Audit Logs > Backups)

/** What the job on hand is doing. The panel shows only this fixed word; the reason stays in this log. */
let step = '';

const newRunId = () => runId(Date.now(), randomBytes(10));

/** The clock may step back while a job runs; a run never ends before it began. */
const endOf = (startedAt) => new Date(Math.max(Date.now(), Date.parse(startedAt))).toISOString();

const text = (value) => (value == null ? 'null' : `'${String(value).replaceAll("'", "''")}'`);

const runRow = (run) => `insert into security.backup_runs
  (id, kind, outcome, asked, database_name, started_at, finished_at, backup_name, bytes, last_change_at,
   failed_step)
  values (${text(run.id)}, ${text(run.kind)}, ${text(run.failedStep ? 'failed' : 'done')},
    ${run.asked === true}, ${text(run.database)}, ${text(run.startedAt)}, ${text(run.finishedAt)},
    ${text(run.backup)}, ${run.bytes ?? 'null'}, ${text(run.lastChange)}, ${text(run.failedStep)})
  on conflict (id) do nothing;`;

/** Writes the runs the database does not have yet, and how it stands. The backups never wait for it: what
 *  cannot be written now is tried again with the next report. */
async function report(name, running) {
  const { unreported = [], health, backup, drill } = readState(name);
  try {
    // A version of the platform from before the page has no tables for it.
    if ((await psql("select to_regclass('security.backup_status') is null")) === 't') return;
    await psql(
      `insert into security.backup_status
        (id, database_name, reported_at, problems, running_kind, running_since, last_backup_at, last_drill_at)
      values (1, ${text(name)}, now(), array[${(health?.problems ?? []).map(text)}]::varchar(32)[],
        ${text(running?.kind)}, ${text(running?.since)}, ${text(backup?.finishedAt)}, ${text(drill?.at)})
      on conflict (id) do update set database_name = excluded.database_name,
        reported_at = excluded.reported_at, problems = excluded.problems,
        running_kind = excluded.running_kind, running_since = excluded.running_since,
        last_backup_at = excluded.last_backup_at, last_drill_at = excluded.last_drill_at`,
      { user: OWNER },
    );
    // One by one: a run the database refuses holds up neither the state nor the other runs.
    const sent = new Set();
    for (const run of unreported) {
      await psql(runRow(run), { user: OWNER }).then(
        () => sent.add(run.id),
        (error) => say('backup.report-failed', { run: run.id, error: error.message }),
      );
    }
    const left = (readState(name).unreported ?? []).filter((run) => !sent.has(run.id));
    saveState(name, { unreported: left.length > 0 ? left : undefined });
  } catch (error) {
    say('backup.report-failed', { error: error.message });
  }
}

// --- The jobs

async function fullBackup(database) {
  step = 'copy';
  await checkSame(database);
  const startedAt = new Date().toISOString();
  // The name makes sure that the backup found below is this one.
  const id = randomUUID();
  // Useful, but no reason to go without a backup.
  const audit = await auditHeads().catch((error) => {
    say('backup.audit-not-read', { error: error.message });
    return [];
  });
  await walg(
    database,
    ['backup-push', '--wait-for-archive', '--add-user-data', JSON.stringify({ id, audit })],
    6 * 60 * MINUTE,
  );
  step = 'confirm';
  const made = (await backups(database)).find((backup) => backup.user_data?.id === id);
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
async function recover(database, dir, socketDir, { to, within }) {
  const until = Date.now() + within;
  fs.writeFileSync(path.join(dir, 'recovery.signal'), '');
  const settings = {
    listen_addresses: '',
    unix_socket_directories: socketDir,
    archive_mode: 'off',
    restore_command: '/backup/fetch-wal.sh %f %p',
    // Nothing that was written into the settings of the saved database may run here.
    recovery_end_command: '',
    archive_cleanup_command: '',
    shared_preload_libraries: '',
    session_preload_libraries: '',
    local_preload_libraries: '',
    event_triggers: 'off',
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
    { env: { ...process.env, ...storage(database) }, stdio: ['ignore', 'ignore', 'pipe'] },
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
    const patience = setTimeout(() => server.kill('SIGKILL'), 2 * MINUTE);
    await ended;
    clearTimeout(patience);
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
    if (Date.now() > until) {
      server.kill('SIGKILL');
      await ended;
      throw new Error('the restored database did not open in time');
    }
    await sleep(500);
  }
}

/** Facts of a restored database, and an error when it is not whole. */
async function inspect(host) {
  const had = await psql("select count(*) from pg_extension where extname = 'amcheck'", { host });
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
  if (had === '0') await psql('drop extension if exists amcheck', { host });
  const migrations = await psql(
    'select count(*) from public._prisma_migrations where finished_at is not null',
    { host, user: OWNER },
  );
  const [tables, bytes, lastChange, end] = (
    await psql(
      `select (select count(*) from pg_stat_user_tables), pg_database_size(current_database()),
              to_char(pg_last_xact_replay_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
              pg_last_wal_replay_lsn()`,
      { host },
    )
  ).split('|');
  if (!(Number(migrations) > 0)) throw new Error('the restored database has no migrations');
  return {
    migrations: Number(migrations),
    tables: Number(tables),
    bytes: Number(bytes),
    lastChange: lastChange || null,
    end,
  };
}

/** Writes into the change log without changing any table. */
const MARK = "select pg_logical_emit_message(true, 'mondapac.backup', 'mark')";

async function fetchBackup(database, dir, name) {
  await walg(database, ['backup-fetch', dir, name], 6 * 60 * MINUTE);
  fs.chmodSync(dir, 0o700);
}

/** Restores the newest backup beside the live database, with every change up to now, and checks it. */
async function drill(database) {
  const started = Date.now();
  step = 'space';
  fs.rmSync(DRILL_DIR, { recursive: true, force: true });
  try {
    const size = Number(await psql('select sum(pg_database_size(oid)) from pg_database'));
    const disk = fs.statfsSync(STATE_DIR);
    if (disk.bavail * disk.bsize < size * 1.5 + 2 ** 30)
      throw new Error(
        'not enough free disk space for a drill (needs 1.5 times the database and 1 GB)',
      );
    step = 'send';
    // A mark in the change log. The restored database must hold it, or changes got lost on the way.
    const mark = await psql(
      `begin; ${MARK}; commit;
       select to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
       select pg_walfile_name(pg_switch_wal())`,
    );
    const [markedAt, segment] = mark.split('\n').slice(-2);
    await stored(database, segment);
    step = 'fetch';
    const from = pickBackup(await backups(database));
    if (!from) throw new Error('there is no backup to restore');
    fs.mkdirSync(DRILL_DIR, { mode: 0o700 });
    const data = path.join(DRILL_DIR, 'data');
    await fetchBackup(database, data, from.backup_name);
    step = 'replay';
    const server = await recover(database, data, DRILL_DIR, { within: 6 * HOUR });
    let facts;
    step = 'check';
    try {
      facts = await inspect(DRILL_DIR);
    } finally {
      await server.stop();
    }
    if (!holdsMark(markedAt, facts.lastChange))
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
async function stored(database, segment) {
  const until = Date.now() + 10 * MINUTE;
  while (Date.now() < until) {
    const found = await walg(database, ['wal-fetch', segment, '/tmp/drill-segment'], MINUTE).then(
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

/** The name of the running database. A new one gets it with its first piece of the change log. */
const databaseName = () => psql(`select trim(pg_read_file('${NAME_FILE}', true))`);

/** A new or restored database took over: stop. Docker starts this program again, and it begins with that one. */
async function checkSame(name) {
  const running = await databaseName().catch(() => name);
  if (running !== name) throw new Error('another database runs now');
}

let listed = { at: 0, name: null };

async function look(name) {
  const oldest = unsent()
    .map((file) =>
      fs.statSync(path.join(SPOOL, file.database, file.name), { throwIfNoEntry: false }),
    )
    .filter(Boolean)
    .map((file) => file.mtimeMs);
  const seen = { oldestUnsent: oldest.length ? Math.min(...oldest) : null, database: null };
  try {
    const [archiveMode, waiting] = (
      await psql(
        `select current_setting('archive_mode'), (select count(*) from pg_ls_archive_statusdir()
           where name like '%.ready' and modification < now() - interval '15 minutes')`,
      )
    ).split('|');
    seen.database = { archiveMode, waiting: Number(waiting) };
    const audit = await auditHeads();
    if (JSON.stringify(audit) !== JSON.stringify(readState(name).audit)) {
      saveState(name, { audit });
      say('backup.audit', { audit });
    }
  } catch (error) {
    say('backup.database-not-reached', { error: error.message });
  }
  const last = readState(name).backup?.name;
  if (last && (listed.name !== last || Date.now() - listed.at > HOUR)) {
    try {
      seen.listed = (await backups(name)).some((backup) => backup.backup_name === last);
      if (seen.listed) listed = { at: Date.now(), name: last };
    } catch (error) {
      seen.listed = false;
      say('backup.storage-not-read', { error: error.message });
    }
  }
  return seen;
}

const requests = () =>
  ['backup', 'drill'].filter((kind) => fs.existsSync(`${STATE_DIR}/ask-${kind}`));

async function service() {
  const hour = Number(process.env.BACKUP_HOUR_UTC || '16');
  if (!Number.isInteger(hour) || hour < 0 || hour > 23)
    throw new Error('BACKUP_HOUR_UTC is 0 to 23');
  storage(null);
  fs.rmSync(DRILL_DIR, { recursive: true, force: true });

  // Sends also while no database runs: what a stopped one left behind must not wait for the next.
  const sending = async () => {
    for (;;) {
      try {
        await sleep((await send()) ? 1000 : 15_000);
      } catch (error) {
        say('backup.sending-failed', { error: error.message });
        await sleep(15_000);
      }
    }
  };

  const working = async () => {
    let name = '';
    let nudged = false;
    while (!name) {
      try {
        name = await databaseName();
        if (!name && nudged) say('backup.waiting-for-name');
        // Something to hand over, so that a new database gets its name now and not with its first change.
        // Once only: when the hand-over does not work, PostgreSQL keeps each piece and fills the disk.
        if (!name && !nudged) {
          await psql(`${MARK}; select pg_switch_wal()`);
          nudged = true;
        }
      } catch (error) {
        say('backup.waiting-for-database', { error: error.message });
      }
      if (!name) await sleep(5000);
    }
    if (!isDatabaseName(name)) throw new Error(`the file ${NAME_FILE} of the database is damaged`);
    fs.writeFileSync(CURRENT, name);
    say('service.started', { database: name, hourUtc: hour });

    let job = null;
    let running = null;
    let nextHealth = 0;
    let nextCheck = 0;
    const start = (kind, asked) => {
      running = { kind, since: new Date().toISOString() };
      const ended = (more) => {
        const run = {
          id: newRunId(),
          kind,
          asked,
          database: name,
          startedAt: running.since,
          finishedAt: endOf(running.since),
          ...more,
        };
        // A hundred are two days of failures in a row, while the database cannot be reached.
        saveState(name, { unreported: [...(readState(name).unreported ?? []), run].slice(-100) });
      };
      fs.rmSync(`${STATE_DIR}/ask-${kind}`, { force: true });
      say(`${kind}.started`);
      job = jobs[kind](name)
        .then((result) => {
          const state = readState(name);
          saveState(name, {
            [kind]: result,
            failed: { ...state.failed, [kind]: undefined },
            ...(kind === 'backup' && !state.firstBackupAt
              ? { firstBackupAt: result.finishedAt }
              : {}),
          });
          ended({
            backup: result.name ?? result.backup,
            bytes: result.bytes,
            lastChange: result.lastChange,
          });
          say(`${kind}.finished`, result);
        })
        .catch((error) => {
          const failure = { at: new Date().toISOString(), error: error.message };
          saveState(name, { failed: { ...readState(name).failed, [kind]: failure } });
          ended({ failedStep: step });
          say(`${kind}.failed`, failure);
        })
        .finally(() => {
          job = null;
          running = null;
          nextHealth = 0;
        });
    };
    for (;;) {
      if (Date.now() >= nextCheck) {
        nextCheck = Date.now() + 15_000;
        await checkSame(name);
      }
      if (Date.now() >= nextHealth) {
        nextHealth = Date.now() + HEALTH_EVERY;
        const seen = await look(name);
        const found = problems(readState(name), Date.now(), seen);
        saveState(name, { health: { at: new Date().toISOString(), problems: found } });
        if (found.length === 0) say('backup.healthy');
        else say('backup.unhealthy', { problems: found });
        await report(name, running);
      }
      if (!job) {
        const asked = requests();
        const kind = dueJob(readState(name), Date.now(), hour, asked);
        if (kind) {
          start(kind, asked.includes(kind));
          await report(name, running);
        }
      }
      await sleep(1000);
    }
  };
  await Promise.all([sending(), working()]);
}

const jobs = { backup: fullBackup, drill };

// --- What a person starts

/** What to undo when a person stops the program half way. */
let undo = null;

const emptyDataFolder = () => {
  for (const name of fs.readdirSync(DATA_DIR))
    fs.rmSync(path.join(DATA_DIR, name), { recursive: true, force: true });
};

/** Fails when the storage holds changes after the point the restored database reached. */
async function reachedTheEnd(database, end) {
  const [high, low] = end.split('/').map((part) => parseInt(part, 16));
  const reached = high * 256 + Math.floor(low / 2 ** 24);
  const files = await walg(database, ['st', 'ls', 'wal_005/'], 5 * MINUTE);
  const newest = [...files.matchAll(/\b[0-9A-F]{8}([0-9A-F]{8})([0-9A-F]{8})\.\w+/g)]
    .map(([, major, minor]) => parseInt(major, 16) * 256 + parseInt(minor, 16))
    .reduce((a, b) => Math.max(a, b), 0);
  return newest <= reached;
}

async function restore(args) {
  const { values } = parseArgs({
    args,
    options: { to: { type: 'string' }, latest: { type: 'boolean' }, database: { type: 'string' } },
  });
  if (!values.to === !values.latest) throw new Error('say either --to <moment> or --latest');
  const to = values.to ? parseMoment(values.to) : undefined;
  if (to > Date.now()) throw new Error('that moment has not come yet');
  if (fs.readdirSync(DATA_DIR).length > 0)
    throw new Error(
      'the database folder is not empty, and a restore never writes over a database. Set POSTGRES_DATA_VOLUME in .env.production to a new name first',
    );
  const known = await databases();
  const database = values.database ?? (known.length === 1 ? known[0] : undefined);
  if (!known.includes(database)) {
    await list();
    throw new Error('name one of the databases above with --database');
  }
  const from = pickBackup(await backups(database), to);
  if (!from) throw new Error('this database has no backup from before that moment');
  say('restore.started', { database, backup: from.backup_name, to: values.to ?? 'latest' });
  undo = emptyDataFolder;
  const startedAt = new Date().toISOString();
  try {
    await fetchBackup(database, DATA_DIR, from.backup_name);
    // Now, not at the end: a folder left by a crash must never carry on under the old name.
    const name = `${new Date().toISOString().replace(/[-:]|\.\d+/g, '')}-${randomBytes(4).toString('hex')}`;
    fs.writeFileSync(path.join(DATA_DIR, NAME_FILE), name, { flush: true });
    const server = await recover(database, DATA_DIR, '/tmp', { to, within: 24 * HOUR });
    let facts;
    try {
      facts = await inspect('/tmp');
      // The restored database itself tells the admin panel that it is one.
      await psql(
        runRow({
          id: newRunId(),
          kind: 'restore',
          asked: true,
          database: name,
          startedAt,
          finishedAt: endOf(startedAt),
          backup: from.backup_name,
          bytes: facts.bytes,
          lastChange: facts.lastChange,
        }),
        { host: '/tmp', user: OWNER },
      ).catch((error) => say('restore.not-reported', { error: error.message }));
    } finally {
      await server.stop();
    }
    if (!to && !(await reachedTheEnd(database, facts.end)))
      throw new Error(
        `a piece of the change log is missing after ${facts.lastChange || 'the backup itself'}. The storage holds later ones that cannot be used.` +
          (facts.lastChange
            ? ` To take what there is: --to ${new Date(Date.parse(facts.lastChange) + 1).toISOString()}`
            : ''),
      );
    fs.rmSync(path.join(DATA_DIR, 'pg_wal/.wal-g'), { recursive: true, force: true });
    undo = null;
    say('restore.finished', { ...facts, newName: name });
  } catch (error) {
    // A half restored folder must never be started by mistake.
    emptyDataFolder();
    throw error;
  }
}

async function list() {
  for (const name of await databases()) {
    console.log(`database ${name}`);
    for (const backup of await backups(name))
      console.log(
        `  ${backup.finish_time}  ${backup.backup_name}  ${Math.ceil(backup.uncompressed_size / 2 ** 20)} MB`,
      );
  }
}

async function flush() {
  for (const until = Date.now() + 5 * MINUTE; unsent().length > 0; await sleep(500))
    if (Date.now() > until)
      throw new Error(`${unsent().length} pieces of changes are not stored yet`);
  console.log('Every change that was handed over is stored.');
}

function status(args) {
  const { values } = parseArgs({ args, options: { database: { type: 'string' } } });
  const name = values.database ?? current();
  if (!name || !isDatabaseName(name)) throw new Error('nothing is known yet');
  console.log(JSON.stringify({ database: name, ...readState(name) }, null, 2));
}

function ask(kind) {
  fs.writeFileSync(`${STATE_DIR}/ask-${kind}`, '');
  console.log('Asked. Follow it with: docker compose logs -f backup');
}

/** Of the container: the last look was not long ago and found nothing. */
function healthcheck() {
  const name = current();
  const { health } = name ? readState(name) : {};
  const fresh = health && Date.now() - Date.parse(health.at) < 3 * HEALTH_EVERY;
  if (!fresh || health.problems.length > 0) {
    console.log(health ? health.problems.join(', ') || 'no news' : 'not started yet');
    process.exitCode = 1;
  }
}

for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, () => {
    for (const child of children) child.kill('SIGKILL');
    if (!undo) process.exit(0);
    setTimeout(() => {
      undo();
      say('restore.stopped', { error: 'stopped by a person; the folder is empty again' });
      process.exit(1);
    }, 1000);
  });

const [command, ...rest] = process.argv.slice(2);
const commands = {
  run: service,
  now: () => ask('backup'),
  drill: () => ask('drill'),
  flush,
  status: () => status(rest),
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
