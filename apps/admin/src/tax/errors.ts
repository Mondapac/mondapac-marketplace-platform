import type { ApiFailure } from '../api/client.ts';

const BY_CODE: Readonly<Record<string, string>> = {
  'validation.failed': 'invalid',
  'conflict.stale': 'changed',
  'tax.rate-version-not-found': 'not-found',
  'tax.rate-version-state': 'changed',
  'tax.rate-version-started': 'started',
  'tax.rate-version-start-passed': 'start-passed',
  'tax.rate-version-start-taken': 'start-taken',
  'tax.rate-version-too-many-drafts': 'too-many-drafts',
  'tax.unavailable': 'unavailable',
  'access.unavailable': 'unavailable',
  'request.throttled': 'throttled',
  'request.csrf': 'csrf',
  'access.denied': 'denied',
};

/** The message key (under `tax.error`) for a failed call. */
export function taxProblemOf(failure: ApiFailure): string {
  const { code, status, details } = failure;
  if (code === 'validation.failed') {
    const fields = details?.fields ?? [];
    if (fields.some((field) => field.code === 'missing-category')) return 'missing-category';
    if (fields.some((field) => field.path === 'startsOn')) return 'start-invalid';
  }
  const named = BY_CODE[code];
  if (named !== undefined) return named;
  if (status === 403) return 'denied';
  return status === 503 || status === 0 ? 'unavailable' : 'unknown';
}

/** The page is out of date: it is read again before the admin tries once more. */
export const isOutdated = (problem: string | null): boolean =>
  problem === 'changed' || problem === 'started' || problem === 'not-found';
