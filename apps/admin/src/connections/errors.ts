import type { ApiFailure } from '../api/client.ts';
import { connectionService } from './services.ts';

const BY_CODE: Readonly<Record<string, string>> = {
  'validation.failed': 'invalid',
  'settings.conflict': 'conflict',
  'settings.connection-refused': 'refused',
  'settings.connection-no-answer': 'no-answer',
  'settings.connection-tests-used-up': 'tests-used-up',
  'settings.connection-nothing-to-test': 'conflict',
  'settings.connection-nothing-to-restore': 'nothing-to-restore',
  'settings.connection-nothing-to-remove': 'conflict',
  'settings.connection-nothing-to-confirm': 'conflict',
  'settings.connection-not-offered': 'not-offered',
  'settings.connection-draft-not-found': 'too-late',
  'settings.connection-high-risk': 'high-risk',
  'settings.connections-no-key-store': 'no-key-store',
  'settings.connection-account-not-set': 'account-not-set',
  'settings.connection-server-only': 'server-only',
  'settings.connection-server-not-ready': 'server-not-ready',
  'settings.connection-shared-by-markets': 'shared-by-markets',
  'access.denied': 'denied',
  'access.acting-as-refused': 'acting-as',
  'request.csrf': 'csrf',
  'request.throttled': 'throttled',
};

/** The message key (under `connections.error`) for a failed call or a `blockedBy` code. */
export function connectionProblemOf({
  code,
  status,
  details,
}: Pick<ApiFailure, 'code' | 'status'> & Partial<Pick<ApiFailure, 'details'>>): string {
  // A restore has no fields to mark, so it says this as a whole.
  if (details?.fields?.some((field) => field.code === 'used-elsewhere')) return 'used-elsewhere';
  const named = BY_CODE[code];
  if (named !== undefined) return named;
  if (status === 429) return 'throttled';
  return status === 503 || status === 0 ? 'unavailable' : 'unknown';
}

/** Whole minutes to wait after a refused test, at least one. */
export const waitMinutes = ({ details }: Pick<ApiFailure, 'details'>): number =>
  Math.max(1, Math.ceil((details?.retryAfterSeconds ?? 60) / 60));

/** The message key of why a service may have refused the values, after the plain words; or null. */
export const refusedWhyKey = (outcome: string | undefined, service: string): string | null =>
  outcome === 'refused' && connectionService(service)?.refusedWhy === true
    ? `service.${service}.refused-why`
    : null;

export const sentences = (first: string, second: string | null): string =>
  second === null ? first : `${first} ${second}`;
