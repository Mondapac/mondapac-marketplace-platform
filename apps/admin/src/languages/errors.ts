import type { ApiFailure } from '../api/client.ts';

const BY_CODE: Readonly<Record<string, string>> = {
  'validation.failed': 'invalid',
  'languages.conflict': 'conflict',
  'languages.state-invalid': 'state',
  'languages.not-found': 'not-found',
  'request.throttled': 'throttled',
  'request.csrf': 'csrf',
  'access.denied': 'denied',
  'languages.preview-unavailable': 'preview-unavailable',
};

/** The message key (under `languages.error`) for a failed read or write. */
export function languageProblemOf(failure: ApiFailure): string {
  const named = BY_CODE[failure.code];
  if (named !== undefined) return named;
  if (failure.status === 403) return 'denied';
  return failure.status === 503 || failure.status === 0 ? 'unavailable' : 'unknown';
}
