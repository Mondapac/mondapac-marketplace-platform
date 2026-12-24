import type { ApiFailure } from '../api/client.ts';

const BY_CODE: Readonly<Record<string, string>> = {
  'memberships.conflict': 'stale',
  'conflict.retry': 'stale',
  'memberships.not-found': 'not-found',
  'memberships.override-open': 'override-open',
  'memberships.override-ended': 'override-ended',
  'memberships.grant-limit': 'grant-limit',
  'memberships.move-undone': 'move-undone',
  'batch.too-large': 'too-large',
  'memberships.schedule-open': 'schedule-open',
  'memberships.plan-conflicts': 'plan-conflicts',
  'memberships.unavailable': 'unavailable',
  'validation.failed': 'invalid',
  'request.throttled': 'throttled',
  'request.csrf': 'csrf',
  'access.denied': 'denied',
};

/** The message key (under `memberships.error`) for a failed write. */
export function membershipProblemOf(failure: ApiFailure): string {
  const named = BY_CODE[failure.code];
  if (named !== undefined) return named;
  if (failure.status === 403) return 'denied';
  return failure.status === 503 || failure.status === 0 ? 'unavailable' : 'unknown';
}
