import { Temporal } from '@mondapac/shared-kernel';

/**
 * What the last checks of the audit log say, worst first: `findings` something is open; `never` no
 * check completed yet; `overdue` the last completed one is too old; `unfinished` the last one did
 * not end well; `nothing-found` the last check found nothing. Only the last may be shown in green,
 * always with its age, and none of them says that the log is intact.
 */
export const AUDIT_INTEGRITY_STATES = [
  'findings',
  'never',
  'overdue',
  'unfinished',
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
}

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
  const olderThan = (run: Run, limit: Temporal.Duration) =>
    Temporal.Instant.compare(run.startedAt.add(limit), now) < 0;
  if (
    olderThan(lastCompleteFull, FULL_CHECK_OVERDUE_AFTER) ||
    olderThan(lastComplete, CHECK_OVERDUE_AFTER)
  ) {
    return 'overdue';
  }
  // A check under way neither spoils nor improves the result of the one before it.
  const dead = last.state === 'running' && olderThan(last, CHECK_DEAD_AFTER);
  return !dead && lastEnded?.state === 'complete' ? 'nothing-found' : 'unfinished';
}
