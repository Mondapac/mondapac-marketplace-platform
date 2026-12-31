import { Temporal } from '@mondapac/shared-kernel';

/**
 * What the last checks of the audit log say, worst first: `findings` something is open; `never` no
 * check completed yet; `overdue` the last completed one is too old; `unfinished` the last one did
 * not end well; `cleared` the last one found something that is no longer there; `nothing-found` the
 * last check found nothing. Only the last may be shown in green,
 * always with its age, and none of them says that the log is intact.
 */
export const AUDIT_INTEGRITY_STATES = [
  'findings',
  'never',
  'overdue',
  'unfinished',
  'cleared',
  'nothing-found',
] as const;
export type AuditIntegrityState = (typeof AUDIT_INTEGRITY_STATES)[number];

/** A full check runs once a day, one from the last checkpoint every hour; each with some room. */
export const FULL_CHECK_OVERDUE_AFTER = Temporal.Duration.from({ hours: 26 });
export const CHECK_OVERDUE_AFTER = Temporal.Duration.from({ hours: 3 });
/** A check ends within 10 minutes; one that still runs after this long died. */
export const CHECK_DEAD_AFTER = Temporal.Duration.from({ minutes: 15 });

interface Run {
  readonly startedAt: Temporal.Instant;
  readonly state: string;
  readonly findings: number | null;
}

const olderThan = (run: Run, limit: Temporal.Duration, now: Temporal.Instant) =>
  Temporal.Instant.compare(run.startedAt.add(limit), now) < 0;

/** Whether the last completed check, or the last full one, is too old: also beside an open finding. */
export const auditCheckOverdue = (
  reading: { readonly lastComplete: Run | null; readonly lastCompleteFull: Run | null },
  now: Temporal.Instant,
): boolean =>
  (reading.lastCompleteFull !== null &&
    olderThan(reading.lastCompleteFull, FULL_CHECK_OVERDUE_AFTER, now)) ||
  (reading.lastComplete !== null && olderThan(reading.lastComplete, CHECK_OVERDUE_AFTER, now));

export function auditIntegrityState(
  reading: {
    readonly last: Run | null;
    readonly lastEnded: Run | null;
    readonly lastComplete: Run | null;
    readonly lastCompleteFull: Run | null;
    readonly openFindings: Readonly<Record<string, number>>;
  },
  now: Temporal.Instant,
): AuditIntegrityState {
  if (Object.values(reading.openFindings).some((count) => count > 0)) return 'findings';
  const { last, lastEnded, lastComplete, lastCompleteFull } = reading;
  if (last === null || lastComplete === null || lastCompleteFull === null) return 'never';
  if (auditCheckOverdue(reading, now)) return 'overdue';
  // A check under way neither spoils nor improves the result of the one before it.
  const dead = last.state === 'running' && olderThan(last, CHECK_DEAD_AFTER, now);
  if (dead || lastEnded?.state !== 'complete') return 'unfinished';
  // Its finding may be over before the next check has looked.
  return lastEnded.findings === 0 ? 'nothing-found' : 'cleared';
}

/**
 * How sealing stands: `stopped` it met something it does not pass; `behind` a record waits longer
 * than it should; `never` nothing was sealed yet and nothing waits; `up-to-date` the rest. Read from
 * the rows themselves, so it does not need a sealer or a check that runs.
 */
export const AUDIT_SEALING_STATES = ['stopped', 'behind', 'never', 'up-to-date'] as const;
export type AuditSealingState = (typeof AUDIT_SEALING_STATES)[number];

/** The same time as the sealer's own alarm (LAG_ALERT_AFTER). */
export const SEALING_LATE_AFTER = Temporal.Duration.from({ minutes: 15 });

const STOPPED = [
  'audit.chain.broken',
  'audit.seal.stalled',
  'audit.seal.duplicate-row',
  'audit.checkpoint.conflict',
  'audit.seal.watermark-future',
];

export function auditSealingState(
  sealing: {
    readonly lastSealedAt: Temporal.Instant | null;
    readonly oldestWaitingAt: Temporal.Instant | null;
  },
  openCodes: readonly string[],
  now: Temporal.Instant,
): AuditSealingState {
  if (openCodes.some((code) => STOPPED.includes(code))) return 'stopped';
  const { oldestWaitingAt, lastSealedAt } = sealing;
  const late =
    oldestWaitingAt !== null &&
    Temporal.Instant.compare(oldestWaitingAt.add(SEALING_LATE_AFTER), now) < 0;
  if (late || openCodes.includes('audit.seal.lagging')) return 'behind';
  return lastSealedAt === null ? 'never' : 'up-to-date';
}

/**
 * What the checks say about the copy outside the database: `mismatch` it differs from the log;
 * `unreadable` the last check could not read it; `not-sent` the sealer cannot add to it; `overdue`
 * the last comparison is too old; `matches` the last comparison found no difference; `unknown` no
 * check said anything yet.
 */
export const AUDIT_OUTSIDE_COPY_STATES = [
  'mismatch',
  'unreadable',
  'not-sent',
  'overdue',
  'matches',
  'not-set-up',
  'unknown',
] as const;
export type AuditOutsideCopyState = (typeof AUDIT_OUTSIDE_COPY_STATES)[number];

export function auditOutsideCopyState(
  copy: { readonly state: string | null; readonly lastComparedAt: Temporal.Instant | null },
  openCodes: readonly string[],
  now: Temporal.Instant,
): AuditOutsideCopyState {
  if (openCodes.includes('audit.anchor.mismatch')) return 'mismatch';
  if (copy.state === null) return 'unknown';
  if (copy.state === 'not-set-up') return 'not-set-up';
  if (copy.state === 'unreadable' || openCodes.includes('audit.anchor.unreadable')) {
    return 'unreadable';
  }
  if (openCodes.includes('audit.anchor.failed')) return 'not-sent';
  const { lastComparedAt } = copy;
  return lastComparedAt === null ||
    Temporal.Instant.compare(lastComparedAt.add(CHECK_OVERDUE_AFTER), now) < 0
    ? 'overdue'
    : 'matches';
}
