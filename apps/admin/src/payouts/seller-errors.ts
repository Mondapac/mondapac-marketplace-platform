import type { ApiFailure } from '../api/client.ts';

const BY_CODE: Readonly<Record<string, string>> = {
  'commission-payouts.seller-not-found': 'seller-not-found',
  'commission-payouts.seller-order-not-found': 'order-not-found',
  'commission-payouts.version-conflict': 'version-conflict',
  'commission-payouts.hold-not-found': 'hold-not-found',
  'commission-payouts.hold-already-released': 'hold-released',
  'validation.failed': 'validation',
  'request.throttled': 'throttled',
  'request.csrf': 'session',
  'access.denied': 'denied',
};

/** The message key (under `payouts.seller.error`) for a failed hold call. */
export function sellerProblemOf(failure: ApiFailure): string {
  const named = BY_CODE[failure.code];
  if (named !== undefined) return named;
  return failure.status === 503 || failure.status === 0 ? 'unavailable' : 'unknown';
}

const TERMS_BY_CODE: Readonly<Record<string, string>> = {
  'commission-payouts.seller-not-found': 'seller-not-found',
  'commission-payouts.version-conflict': 'changed',
  'commission-payouts.seller-setting-pending': 'pending',
  'commission-payouts.seller-setting-not-found': 'not-found',
  'commission-payouts.seller-setting-started': 'started',
  'commission-payouts.market-change-pending': 'general-pending',
  'commission-payouts.terms-unavailable': 'terms-unavailable',
  'validation.failed': 'invalid',
  'request.throttled': 'throttled',
  'request.csrf': 'csrf',
  'access.denied': 'denied',
};

/** The message key (under `payouts.seller.terms.error`) for a failed call about a seller's terms. */
export function termsProblemOf({ code, status, details }: ApiFailure): string {
  if (code === 'validation.failed' && details?.fields?.some(({ path }) => path === 'startsOn')) {
    return 'start-invalid';
  }
  const named = TERMS_BY_CODE[code];
  if (named !== undefined) return named;
  if (status === 403) return 'denied';
  return status === 503 || status === 0 ? 'unavailable' : 'unknown';
}

const OUTDATED: ReadonlySet<string> = new Set(['changed', 'pending', 'not-found', 'started']);

/** The card is out of date: it is read again before the admin tries once more. */
export const areTermsOutdated = (problem: string | null): boolean =>
  problem !== null && OUTDATED.has(problem);
