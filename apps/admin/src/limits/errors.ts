import type { ApiFailure } from '../api/client.ts';

const BY_CODE: Readonly<Record<string, string>> = {
  'validation.failed': 'invalid',
  'conflict.stale': 'changed',
  'limit.pending': 'changed',
  'limit.not-found': 'changed',
  'limit.started': 'started',
  'limit.second-admin-required': 'second-admin-required',
  'limit.second-admin-waiting': 'second-admin-waiting',
  'limit.second-admin-missing': 'second-admin-missing',
  'access.unavailable': 'unavailable',
  'access.denied': 'denied',
  'request.throttled': 'throttled',
  'request.csrf': 'csrf',
};

/** The message key (under `limits.error`) for a failed call. */
export function limitProblemOf({
  code,
  status,
  details,
}: Pick<ApiFailure, 'code' | 'status' | 'details'>): string {
  // Two limits of one module would cross, e.g. a lowest price above the highest one.
  if (details?.fields?.some((field) => field.code === 'order')) return 'order';
  const named = BY_CODE[code];
  if (named !== undefined) return named;
  if (status === 403) return 'denied';
  return status === 503 || status === 0 ? 'unavailable' : 'unknown';
}

/** The page is out of date: it is read again before the admin tries once more. */
export const isOutdated = (problem: string | null): boolean =>
  problem === 'changed' || problem === 'started' || problem === 'reload-failed';
