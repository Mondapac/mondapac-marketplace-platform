import type { ApiFailure } from '../api/client.ts';

const BY_CODE: Readonly<Record<string, string>> = {
  'validation.failed': 'invalid',
  'storefront.conflict': 'conflict',
  'storefront.seo-version-not-found': 'version-missing',
  'storefront.seo-image-not-found': 'image-missing',
  'second-factor.required': 'protected',
  'second-factor.enrolment-required': 'protected',
  'access.denied': 'denied',
  'access.acting-as-refused': 'acting-as',
  'request.csrf': 'csrf',
  'request.throttled': 'throttled',
  'request.too-large': 'file-too-large',
  'file.too-large': 'file-too-large',
  'file.unsupported-type': 'file-type',
  'file.too-small': 'file-too-small',
  'file.too-many-pixels': 'file-too-many-pixels',
  'file.not-square': 'file-not-square',
  'file.busy': 'file-busy',
  'file.unreadable': 'file-unreadable',
};

/** The message key (under `seo-settings.error`) for a failed call. */
export function seoProblemOf(failure: ApiFailure): string {
  const named = BY_CODE[failure.code];
  if (named !== undefined) return named;
  if (failure.status === 429) return 'throttled';
  return failure.status === 503 || failure.status === 0 ? 'unavailable' : 'unknown';
}
