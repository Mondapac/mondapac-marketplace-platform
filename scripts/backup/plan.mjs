// What the backup container decides, without doing anything: when a job is due, whether all is well, and
// which backup a restore starts from. Pure functions, tested in apps/api/test/server-backup.spec.ts.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Counted from the start of the last good backup: a day, and time for a long one. */
export const BACKUP_MAX_AGE = 30 * HOUR;
export const DRILL_EVERY = 30 * DAY;
export const DRILL_MAX_AGE = 35 * DAY;
export const UNSENT_MAX_AGE = 15 * MINUTE;
/** After a failed job, how long until the next try. */
export const RETRY = { backup: 30 * MINUTE, drill: HOUR };

/** A finished WAL segment, a timeline history or a backup label: the names PostgreSQL archives. */
export const isWalName = (name) =>
  /^[0-9A-F]{8}\.history$|^[0-9A-F]{24}(\.partial|\.[0-9A-F]{8}\.backup)?$/.test(name);

/** The name of a database in the storage: when it began, and a random end (archive-wal.sh). */
export const isDatabaseName = (name) => /^\d{8}T\d{6}Z-[0-9a-f]{8}$/.test(name);

/** The id of a run in the panel's log: UUIDv7, the only kind the audit log takes. `random` is 10 bytes. */
export function runId(now, random) {
  const hex = [now.toString(16).padStart(12, '0'), Buffer.from(random).toString('hex')].join('');
  const variant = ((parseInt(hex[16], 16) & 3) | 8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Whether a piece of the change log is missing between the last one sent and this one. */
export function leavesGap(last, name) {
  const segment = /^[0-9A-F]{24}$/;
  if (!last || !segment.test(name) || name <= last) return false;
  // A name is the timeline, then the number in two halves; the second one counts to FF.
  if (name.slice(0, 8) !== last.slice(0, 8)) return true;
  const number = (text) => BigInt(`0x${text.slice(8, 16)}`) * 256n + BigInt(`0x${text.slice(16)}`);
  return number(name) !== number(last) + 1n;
}

/** The newest daily start time that is not after `now`. */
export function lastSlot(now, hourUtc) {
  const slot = new Date(now);
  slot.setUTCHours(hourUtc, 0, 0, 0);
  return slot.getTime() > now ? slot.getTime() - DAY : slot.getTime();
}

const time = (iso) => (iso ? Date.parse(iso) : null);

/** A piece of the change log got lost after the last full backup: only a new one closes that. */
const hasGap = (state) =>
  Boolean(state.gapAt) && !(time(state.backup?.startedAt) > time(state.gapAt));

/** `backup`, `drill` or null. `asked` holds what a person asked for; it goes first and skips the waits. */
export function dueJob(state, now, hourUtc, asked = []) {
  if (asked.includes('backup')) return 'backup';
  if (asked.includes('drill')) return 'drill';
  const waits = (kind) => {
    const failed = time(state.failed?.[kind]?.at);
    return failed !== null && now - failed < RETRY[kind];
  };
  const backup = time(state.backup?.startedAt);
  const wanted = backup === null || backup < lastSlot(now, hourUtc) || hasGap(state);
  if (wanted && !waits('backup')) return 'backup';
  if (backup === null || hasGap(state)) return null;
  const drill = time(state.drill?.at);
  // A failed one is tried again, also when a person started it and the last good one is not old.
  const due = drill === null || now - drill >= DRILL_EVERY || state.failed?.drill;
  if (due && !waits('drill')) return 'drill';
  return null;
}

/** Whether a restored database holds the mark that was written at `markedAt`. Without any known last change
 *  it does not. */
export function holdsMark(markedAt, lastChange) {
  return Date.parse(markedAt) - Date.parse(lastChange) <= 2000;
}

/** Why the backups cannot be trusted right now, as fixed codes. Empty: all is well. */
export function problems(state, now, seen) {
  const found = [];
  const backup = time(state.backup?.startedAt);
  if (backup === null) found.push('no-backup-yet');
  else if (now - backup > BACKUP_MAX_AGE) found.push('backup-too-old');
  if (backup !== null && seen.listed === false) found.push('backup-not-in-storage');
  if (hasGap(state)) found.push('changes-missing');
  if (seen.oldestUnsent !== null && now - seen.oldestUnsent > UNSENT_MAX_AGE)
    found.push('changes-not-sent');
  if (!seen.database) found.push('database-not-reached');
  else {
    if (seen.database.archiveMode !== 'on') found.push('archiving-off');
    if (seen.database.waiting > 0) found.push('archiving-stuck');
  }
  if (state.failed?.drill) found.push('restore-drill-failed');
  // The first drill follows the first backup at once; a day is enough for it, retries included.
  const drill = time(state.drill?.at);
  if (drill === null) {
    const first = time(state.firstBackupAt);
    if (first !== null && now - first > DAY) found.push('no-restore-drill-yet');
  } else if (now - drill > DRILL_MAX_AGE) found.push('restore-drill-too-old');
  return found;
}

/** The newest backup that was finished at `to` (ms), or the newest of all. `list`: WAL-G's own JSON. */
export function pickBackup(list, to = Infinity) {
  const usable = list
    .filter((backup) => Date.parse(backup.finish_time ?? backup.time) <= to)
    .sort((a, b) => Date.parse(a.finish_time ?? a.time) - Date.parse(b.finish_time ?? b.time));
  return usable.at(-1) ?? null;
}

/** A moment with a time zone, as ms, or an error a person understands. */
export function parseMoment(text) {
  const ms = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)$/.test(text)
    ? Date.parse(text)
    : NaN;
  if (Number.isNaN(ms))
    throw new Error(`"${text}" is no moment. Write it like 2027-01-31T14:05:00+10:00`);
  return ms;
}
