import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { parseId } from '@mondapac/shared-kernel';
import path from 'node:path';

const REPO_ROOT = path.resolve(__dirname, '../../..');

/** What scripts/backup/plan.mjs answers. The container itself is tried by scripts/backup/try/try.sh. */
function plan(expression: string): unknown {
  const answer = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import * as plan from './scripts/backup/plan.mjs';
       const at = (text) => Date.parse(text);
       console.log(JSON.stringify(${expression}));`,
    ],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  );
  expect(answer.stderr).toBe('');
  return JSON.parse(answer.stdout);
}

const NIGHT = '2027-01-10T16:00:00Z';
const well = {
  backup: { startedAt: NIGHT },
  firstBackupAt: '2027-01-01T00:00:00Z',
  drill: { at: '2027-01-01T01:00:00Z' },
};
const seen = { oldestUnsent: null, database: { archiveMode: 'on', waiting: 0 } };
const due = (state: object, now: string, asked: string[] = []) =>
  plan(`plan.dueJob(${JSON.stringify(state)}, at('${now}'), 16, ${JSON.stringify(asked)})`);
const problems = (state: object, now: string, change: object = {}) =>
  plan(
    `plan.problems(${JSON.stringify(state)}, at('${now}'), ${JSON.stringify({ ...seen, ...change })})`,
  );

describe('the automatic backups of a server', () => {
  it('makes a full backup at once on a new server, then one each night', () => {
    expect(due({}, '2027-01-10T03:00:00Z')).toBe('backup');
    expect(due(well, '2027-01-11T15:59:00Z')).toBeNull();
    expect(due(well, '2027-01-11T16:00:00Z')).toBe('backup');
  });

  it('tries a failed backup again after half an hour, not at once', () => {
    const failed = { ...well, failed: { backup: { at: '2027-01-11T16:05:00Z' } } };
    expect(due(failed, '2027-01-11T16:20:00Z')).toBeNull();
    expect(due(failed, '2027-01-11T16:36:00Z')).toBe('backup');
  });

  it('makes a full backup when a piece of the changes was lost, and is not healthy before', () => {
    const gap = { ...well, gapAt: '2027-01-11T09:00:00Z' };
    expect(due(gap, '2027-01-11T09:01:00Z')).toBe('backup');
    expect(problems(gap, '2027-01-11T09:01:00Z')).toEqual(['changes-missing']);
    const closed = { ...gap, backup: { startedAt: '2027-01-11T09:01:00Z' } };
    expect(due(closed, '2027-01-11T09:05:00Z')).toBeNull();
    expect(problems(closed, '2027-01-11T09:05:00Z')).toEqual([]);
  });

  it.each([
    ['0000000100000000000000FE', '0000000100000000000000FF', false],
    ['0000000100000000000000FF', '000000010000000100000000', false],
    ['000000010000000000000003', '000000010000000000000005', true],
    ['000000010000000000000003', '000000020000000000000004', true],
    // The same or an older one again: a repeated try.
    ['000000010000000000000003', '000000010000000000000003', false],
    ['000000010000000000000003', '000000010000000000000001', false],
    ['000000010000000000000003', '00000002.history', false],
  ])('after %s comes %s: a gap is %s', (last, name, gap) => {
    expect(plan(`plan.leavesGap('${last}', '${name}')`)).toBe(gap);
  });

  it('tries a failed drill again after an hour, also when the last good one is not old', () => {
    const failed = { ...well, failed: { drill: { at: '2027-01-11T09:00:00Z' } } };
    expect(due(failed, '2027-01-11T09:59:00Z')).toBeNull();
    expect(due(failed, '2027-01-11T10:00:00Z')).toBe('drill');
  });

  it.each([
    ['2027-01-11T09:00:00.500Z', true],
    ['2027-01-11T08:59:57Z', false],
    [null, false],
    ['', false],
  ])('a restored database whose last change is %s holds the mark of 09:00: %s', (last, holds) => {
    expect(plan(`plan.holdsMark('2027-01-11T09:00:00Z', ${JSON.stringify(last)})`)).toBe(holds);
  });

  it('names a run with a UUIDv7, the only kind of id the audit log takes', () => {
    const name = (now: number, byte: number) =>
      plan(`plan.runId(${now}, Buffer.alloc(10, ${byte}))`) as string;
    expect(name(Date.parse('2027-01-11T09:00:00Z'), 0xff)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7fff-bfff-f{12}$/,
    );
    expect(parseId(name(1, 0))).toMatchObject({ ok: true });
  });

  it('makes a restore drill after the first backup and each month, never before a backup', () => {
    expect(due({ backup: well.backup }, '2027-01-10T17:00:00Z')).toBe('drill');
    expect(due(well, '2027-01-11T02:00:00Z')).toBeNull();
    const later = { ...well, backup: { startedAt: '2027-01-31T16:00:00Z' } };
    expect(due(later, '2027-01-31T17:00:00Z')).toBe('drill');
    const none = { failed: { backup: { at: NIGHT } } };
    expect(due(none, '2027-01-10T16:10:00Z')).toBeNull();
  });

  it('does what a person asks for without waiting', () => {
    expect(due(well, '2027-01-10T18:00:00Z', ['drill'])).toBe('drill');
    expect(due(well, '2027-01-10T18:00:00Z', ['drill', 'backup'])).toBe('backup');
  });

  it('says that all is well only while every part is', () => {
    const now = '2027-01-11T10:00:00Z';
    expect(problems(well, now)).toEqual([]);
    expect(problems({}, now)).toEqual(['no-backup-yet']);
    expect(problems(well, '2027-01-11T22:30:00Z')).toEqual(['backup-too-old']);
    expect(problems(well, now, { oldestUnsent: Date.parse('2027-01-11T09:40:00Z') })).toEqual([
      'changes-not-sent',
    ]);
    expect(problems(well, now, { database: null })).toEqual(['database-not-reached']);
    expect(problems(well, now, { database: { archiveMode: 'off', waiting: 2 } })).toEqual([
      'archiving-off',
      'archiving-stuck',
    ]);
    expect(problems(well, now, { listed: false })).toEqual(['backup-not-in-storage']);
    const failed = { ...well, failed: { drill: { at: '2027-01-11T09:59:00Z' } } };
    expect(problems(failed, now)).toEqual(['restore-drill-failed']);
    expect(problems({ ...well, drill: undefined }, now)).toEqual(['no-restore-drill-yet']);
    expect(problems({ ...well, drill: { at: '2026-12-01T00:00:00Z' } }, now)).toEqual([
      'restore-drill-too-old',
    ]);
  });

  it('starts a restore from the last backup that was finished at the moment', () => {
    const list = `[
      { backup_name: 'b', finish_time: '2027-01-02T16:01:00Z' },
      { backup_name: 'a', finish_time: '2027-01-01T16:01:00Z' },
    ]`;
    expect(plan(`plan.pickBackup(${list}).backup_name`)).toBe('b');
    expect(plan(`plan.pickBackup(${list}, at('2027-01-02T16:00:30Z')).backup_name`)).toBe('a');
    expect(plan(`plan.pickBackup(${list}, at('2027-01-01T00:00:00Z'))`)).toBeNull();
  });

  it('takes a moment only with its time zone', () => {
    expect(plan(`plan.parseMoment('2027-01-31T14:05:00+10:00')`)).toBe(
      Date.parse('2027-01-31T04:05:00Z'),
    );
    for (const text of ['yesterday', '2027-01-31', '2027-01-31T14:05:00', '2027-13-31T14:05:00Z'])
      expect(
        plan(`(() => { try { return plan.parseMoment('${text}'); } catch { return 'no'; } })()`),
      ).toBe('no');
  });

  it('sends only what PostgreSQL archives', () => {
    const names = [
      '000000010000000000000003',
      '00000002.history',
      '000000010000000000000003.00000028.backup',
      '.000000010000000000000004.tmp',
      'other',
    ];
    expect(plan(`${JSON.stringify(names)}.filter(plan.isWalName)`)).toEqual(names.slice(0, 3));
  });

  it('is off unless a command names its file, and never on a network of the apps', () => {
    const read = (file: string) => readFileSync(path.join(REPO_ROOT, file), 'utf8');
    expect(read('docker-compose.prod.yml')).not.toMatch(/archive_mode|BACKUP_/);
    const overlay = read('docker-compose.backup.yml');
    expect(overlay.match(/networks: \[.*\]/g)).toEqual(['networks: [backup]']);
  });
});

describe('the reading of the change log in a restore', () => {
  // PostgreSQL opens the database at 1 to 125, and stops above. Only "does not exist" may open it.
  it.each([
    [0, 0],
    [74, 1],
    [1, 255],
  ])('WAL-G ends with %s: the script ends with %s', (walg, code) => {
    const folder = mkdtempSync(path.join(tmpdir(), 'fetch-wal-'));
    try {
      writeFileSync(path.join(folder, 'wal-g'), `#!/bin/sh\nexit ${walg}\n`, { mode: 0o755 });
      writeFileSync(path.join(folder, 'sleep'), '#!/bin/sh\n', { mode: 0o755 });
      const script = path.join(REPO_ROOT, 'scripts/backup/fetch-wal.sh');
      const env = { ...process.env, PATH: `${folder}:${process.env.PATH}` };
      expect(spawnSync('sh', [script, 'a', 'b'], { env }).status).toBe(code);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe('the hand-over of a piece of the change log', () => {
  let folder: string;
  let script: string;
  beforeEach(() => {
    folder = mkdtempSync(path.join(tmpdir(), 'archive-wal-'));
    script = path.join(folder, 'archive-wal.sh');
    const committed = readFileSync(path.join(REPO_ROOT, 'scripts/backup/archive-wal.sh'), 'utf8');
    const own = committed.replace('/var/run/postgresql/wal-spool', path.join(folder, 'spool'));
    expect(own).not.toBe(committed);
    writeFileSync(script, own);
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));
  /** Runs in the data folder, as PostgreSQL does. */
  const archive = (data: string, text: string) => {
    mkdirSync(path.join(folder, data), { recursive: true });
    writeFileSync(path.join(folder, data, 'piece'), text);
    return spawnSync('sh', [script, 'piece', '0001'], { cwd: path.join(folder, data) }).status;
  };
  const handedOver = (name: string) =>
    readFileSync(path.join(folder, 'spool', name, '0001'), 'utf8');
  const nameOf = (data: string) =>
    readFileSync(path.join(folder, data, 'mondapac_backup_name'), 'utf8');

  it('copies it once, accepts the same file again, and refuses another one of that name', () => {
    expect(archive('data', 'one')).toBe(0);
    expect(handedOver(nameOf('data'))).toBe('one');
    expect(archive('data', 'one')).toBe(0);
    expect(archive('data', 'two')).not.toBe(0);
    expect(handedOver(nameOf('data'))).toBe('one');
  });

  it('keeps the pieces of two databases apart', () => {
    expect(archive('old', 'one')).toBe(0);
    expect(archive('new', 'two')).toBe(0);
    expect(plan(`plan.isDatabaseName('${nameOf('new')}')`)).toBe(true);
    expect([handedOver(nameOf('old')), handedOver(nameOf('new'))]).toEqual(['one', 'two']);
  });
});
