import type { ApiFailure } from '../api/client.ts';

const BY_CODE: Readonly<Record<string, string>> = {
  'validation.failed': 'invalid',
  'commission-payouts.version-conflict': 'changed',
  'commission-payouts.market-commission-pending': 'pending',
  'commission-payouts.seller-changes-pending': 'seller-changes',
  'commission-payouts.category-not-found': 'category-not-found',
  'commission-payouts.category-change-pending': 'category-pending',
  'commission-payouts.market-commission-not-found': 'not-found',
  'commission-payouts.market-commission-started': 'started',
  'commission-payouts.rate-unavailable': 'rate-unavailable',
  'commission-payouts.unavailable': 'unavailable',
  'access.unavailable': 'unavailable',
  'request.throttled': 'throttled',
  'request.csrf': 'csrf',
  'access.denied': 'denied',
};

const OUTDATED: ReadonlySet<string> = new Set([
  ...['changed', 'pending', 'not-found', 'started', 'category-not-found', 'category-pending'],
]);

/** The message key (under `commission-settings.error`) for a failed call. */
export function commissionProblemOf({ code, status, details }: ApiFailure): string {
  if (code === 'validation.failed' && details?.fields?.some(({ path }) => path === 'startsOn')) {
    return 'start-invalid';
  }
  const named = BY_CODE[code];
  if (named !== undefined) return named;
  if (status === 403) return 'denied';
  return status === 503 || status === 0 ? 'unavailable' : 'unknown';
}

/** The page is out of date: it is read again before the admin tries once more. */
export const isOutdated = (problem: string | null): boolean =>
  problem !== null && OUTDATED.has(problem);
