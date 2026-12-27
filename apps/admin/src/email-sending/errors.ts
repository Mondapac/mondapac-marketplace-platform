import type { ApiFailure } from '../api/client.ts';

const BY_CODE: Readonly<Record<string, string>> = {
  'validation.failed': 'invalid',
  'settings.conflict': 'conflict',
  'settings.mail-sending-not-ready': 'not-ready',
  'notifications.mail-text-test-no-address': 'no-address',
  'notifications.mail-delivery-limit': 'limit',
  'notifications.mail-blocks-unavailable': 'no-block-key',
  'access.denied': 'denied',
  'access.acting-as-refused': 'acting-as',
  'request.csrf': 'csrf',
  'request.throttled': 'throttled',
};

/** The message key (under `email-sending.error`) for a failed call. */
export function emailSendingProblemOf({ code, status }: Pick<ApiFailure, 'code' | 'status'>) {
  const named = BY_CODE[code];
  if (named !== undefined) return named;
  if (status === 429) return 'throttled';
  return status === 503 || status === 0 ? 'unavailable' : 'unknown';
}
