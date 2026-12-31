import type { Temporal } from '@mondapac/shared-kernel';
import type { AuditAlertCode } from '../../../platform/audit/audit-alerts';
import {
  AUDIT_FINDING_RULES,
  type AuditFindingSeverity,
} from '../../../platform/audit/audit-finding-policy';
import type { AuditCheckRunState, AuditCheckRunView } from '../../../platform/audit/audit-checks';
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

export const UNFINISHED_STATES: readonly AuditCheckRunState[] = [
  'incomplete',
  'failed',
  'abandoned',
];

/** A check that started before this and still says `running` died with its process. */
export const deadBefore = (now: Temporal.Instant): Temporal.Instant =>
  now.subtract(CHECK_DEAD_AFTER);

export function auditCheckResult(
  run: Pick<AuditCheckRunView, 'state' | 'findings' | 'startedAt'>,
  now: Temporal.Instant,
): AuditCheckResult {
  if ((run.findings ?? 0) > 0) return 'problem-found';
  if (run.state === 'running') {
    const alive = run.startedAt.epochNanoseconds >= deadBefore(now).epochNanoseconds;
    return alive ? 'running' : 'not-finished';
  }
  return run.state === 'complete' ? 'nothing-found' : 'not-finished';
}

const RULES = Object.entries(AUDIT_FINDING_RULES) as [
  AuditAlertCode,
  (typeof AUDIT_FINDING_RULES)[AuditAlertCode],
][];

/** The kinds of finding as the API names them: the codes of the security event. */
export const AUDIT_FINDING_TYPES: readonly string[] = RULES.map(([, { event }]) => event);

/** What the API calls a stored code; `unknown` for one that this build does not know. */
export const findingTypeOf = (code: string): string =>
  RULES.find(([known]) => known === code)?.[1].event ?? 'unknown';

/** The stored codes of a kind of finding and a severity; null when neither is asked for. */
export function findingCodes(
  type: string | null,
  severity: AuditFindingSeverity | null,
): readonly AuditAlertCode[] | null {
  if (type === null && severity === null) return null;
  return RULES.filter(
    ([, rule]) =>
      (type === null || rule.event === type) && (severity === null || rule.severity === severity),
  ).map(([code]) => code);
}
