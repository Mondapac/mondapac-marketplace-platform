import type { ApiFailure } from '../api/client.ts';

/** How the panel words a refused shop referral command: one message id per answer of the API. */
export type SellerReferralProblem =
  'network' | 'unavailable' | 'denied' | 'check' | 'changed' | 'decided' | 'gone' | 'generic';

const BY_CODE: Readonly<Record<string, SellerReferralProblem>> = {
  network: 'network',
  'marketing.unavailable': 'unavailable',
  'access.unavailable': 'unavailable',
  'validation.failed': 'check',
  'marketing.changed': 'changed',
  'marketing.invalid-state': 'decided',
  'marketing.not-found': 'gone',
};

export const sellerReferralProblemOf = (failure: ApiFailure): SellerReferralProblem =>
  BY_CODE[failure.code] ?? (failure.status === 403 ? 'denied' : 'generic');
