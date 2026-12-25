import type { ApiFailure } from '../api/client.ts';

const BY_CODE: Readonly<Record<string, string>> = {
  'validation.failed': 'invalid',
  'storefront.conflict': 'conflict',
  'storefront.site-logo-image-not-found': 'image-missing',
  'access.denied': 'denied',
  'access.acting-as-refused': 'acting-as',
  'request.csrf': 'csrf',
  'request.throttled': 'throttled',
  'request.too-large': 'file-too-large',
  'file.too-large': 'file-too-large',
  'file.unsupported-type': 'file-type',
  'file.too-small': 'file-too-small',
  'file.too-many-pixels': 'file-too-many-pixels',
  'file.bad-shape': 'file-bad-shape',
  'file.unreadable': 'file-unreadable',
};

/** The message key (under `appearance-settings.error`) for a failed call. */
export function appearanceProblemOf(failure: ApiFailure): string {
  const fields = failure.details?.fields;
  if (
    Array.isArray(fields) &&
    fields.some(
      (field: unknown) => (field as { path?: unknown } | null)?.path === 'pickerLanguages',
    )
  ) {
    return 'language-unpublished';
  }
  const named = BY_CODE[failure.code];
  if (named !== undefined) return named;
  if (failure.status === 429) return 'throttled';
  return failure.status === 503 || failure.status === 0 ? 'unavailable' : 'unknown';
}
