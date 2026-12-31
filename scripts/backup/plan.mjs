// What the backup container decides, without doing anything: when a job is due, whether all is well, and
// which backup a restore starts from. Pure functions, tested in apps/api/test/server-backup.spec.ts.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const BACKUP_MAX_AGE = 26 * HOUR;
export const DRILL_EVERY = 30 * DAY;
export const DRILL_MAX_AGE = 35 * DAY;
export const UNSENT_MAX_AGE = 15 * MINUTE;
/** After a failed job, how long until the next try. */
export const RETRY = { backup: 30 * MINUTE, drill: 6 * HOUR };

/** A finished WAL segment, a timeline history or a backup label: the names PostgreSQL archives. */
export const isWalName = (name) =>
  /^[0-9A-F]{8}\.history$|^[0-9A-F]{24}(\.partial|\.[0-9A-F]{8}\.backup)?$/.test(name);

/** The newest daily start time that is not after `now`. */
export function lastSlot(now, hourUtc) {
  const slot = new Date(now);
  slot.setUTCHours(hourUtc, 0, 0, 0);
  return slot.getTime() > now ? slot.getTime() - DAY : slot.getTime();
}

const time = (iso) => (iso ? Date.parse(iso) : null);

/** `backup`, `drill` or null. `asked` holds what a person asked for; it goes first and skips the waits. */
export function dueJob(state, now, hourUtc, asked = []) {
  if (asked.includes('backup')) return 'backup';
  if (asked.includes('drill')) return 'drill';
  const waits = (kind) => {
    const failed = time(state.failed?.[kind]?.at);
    return failed !== null && now - failed < RETRY[kind];
  };
  const backup = time(state.backup?.startedAt);
  if ((backup === null || backup < lastSlot(now, hourUtc)) && !waits('backup')) return 'backup';
  if (backup === null) return null;
  const drill = time(state.drill?.at);
  if ((drill === null || now - drill >= DRILL_EVERY) && !waits('drill')) return 'drill';
  return null;
}

/** Why the backups cannot be trusted right now, as fixed codes. Empty: all is well. */
export function problems(state, now, seen) {
  const found = [];
  const backup = time(state.backup?.startedAt);
  if (backup === null) found.push('no-backup-yet');
  else if (now - backup > BACKUP_MAX_AGE) found.push('backup-too-old');
  if (seen.oldestUnsent !== null && now - seen.oldestUnsent > UNSENT_MAX_AGE)
    found.push('changes-not-sent');
  if (!seen.database) found.push('database-not-reached');
  else {
    if (seen.database.archiveMode !== 'on') found.push('archiving-off');
    if (seen.database.waiting > 0) found.push('archiving-stuck');
  }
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
