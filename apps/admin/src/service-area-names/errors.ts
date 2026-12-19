import type { ApiFailure } from '../api/client.ts';

const BY_CODE: Readonly<Record<string, string>> = {
  'validation.failed': 'invalid',
  'service-area.not-found': 'not-found',
  'request.throttled': 'throttled',
  'request.csrf': 'csrf',
  'access.denied': 'denied',
};

/** The message key (under `serviceAreas.error`) for a failed write. */
export function areaProblemOf(failure: ApiFailure): string {
  const named = BY_CODE[failure.code];
  if (named !== undefined) return named;
  if (failure.status === 403) return 'denied';
  return failure.status === 503 || failure.status === 0 ? 'unavailable' : 'unknown';
}

/** The name of a language tag in English ("fa" is "Persian"); the tag itself when unknown. */
export function languageLabel(tag: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

const SWITCH_BY_CODE: Readonly<Record<string, string>> = {
  'conflict.stale': 'stale',
  'service-area.not-found': 'not-found',
  'request.csrf': 'csrf',
  'access.denied': 'denied',
  'second-factor.enrolment-required': 'enrol',
  'validation.failed': 'unknown',
};

/** The message key (under `serviceAreas.switch.error`) for a refused switch. */
export function switchProblemOf(failure: ApiFailure): string {
  const named = SWITCH_BY_CODE[failure.code];
  if (named !== undefined) return named;
  if (failure.status === 403) return 'denied';
  if (failure.status === 409) return 'stale';
  return failure.status === 503 || failure.status === 0 ? 'unavailable' : 'unknown';
}
