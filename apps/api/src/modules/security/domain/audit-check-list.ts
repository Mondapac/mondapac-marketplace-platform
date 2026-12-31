import type { Temporal } from '@mondapac/shared-kernel';
import { CHECK_DEAD_AFTER } from './audit-integrity';

// The checks of the audit log as the super list of the page Audit Logs > Integrity.

export const AUDIT_CHECK_VIEWS = ['all', 'problems', 'unfinished', 'by-staff'] as const;
export const AUDIT_CHECK_SORTS = ['started', 'records', 'findings'] as const;
export const AUDIT_CHECK_KINDS = ['full', 'incremental'] as const;
export const AUDIT_CHECK_STARTED_BY = ['schedule', 'person'] as const;
export const AUDIT_CHECK_COPIES = ['read', 'recent', 'unreadable', 'not-set-up'] as const;
export const AUDIT_FINDING_SEVERITIES = ['s1', 's2', 's3'] as const;

/**
 * How a check ended, for a person: a problem it found wins over not having finished, and
 * `nothing-found` is only a check that finished and found nothing, no more than that.
 */
export const AUDIT_CHECK_RESULTS = [
  'nothing-found',
  'problem-found',
  'not-finished',
  'running',
] as const;
export type AuditCheckResult = (typeof AUDIT_CHECK_RESULTS)[number];

export const AUDIT_CHECK_EXPORT_COLUMNS = [
  'finished',
  'started-by',
  'records',
  'findings',
  'copy',
] as const;
export type AuditCheckExportColumn = (typeof AUDIT_CHECK_EXPORT_COLUMNS)[number];

export const UNFINISHED_STATES = ['incomplete', 'failed', 'abandoned'] as const;

/** A check that started before this and still says `running` died with its process. */
export const deadBefore = (now: Temporal.Instant): Temporal.Instant =>
  now.subtract(CHECK_DEAD_AFTER);

export function auditCheckResult(
  run: {
    readonly state: string;
    readonly findings: number | null;
    readonly startedAt: Temporal.Instant;
  },
  now: Temporal.Instant,
): AuditCheckResult {
  if ((run.findings ?? 0) > 0) return 'problem-found';
  if (run.state === 'running') {
    const alive = run.startedAt.epochNanoseconds >= deadBefore(now).epochNanoseconds;
    return alive ? 'running' : 'not-finished';
  }
  return run.state === 'complete' ? 'nothing-found' : 'not-finished';
}
