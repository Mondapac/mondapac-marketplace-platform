import type { ApiFailure } from '../api/client.ts';

/** How the panel words a refused referral command: one message id per answer of the API. */
export type ReferralProblem =
  | 'network'
  | 'unavailable'
  | 'denied'
  | 'disabled'
  | 'check'
  | 'program-changed'
  | 'tax-ruling'
  | 'referral-changed'
  | 'referral-decided'
  | 'not-reopenable'
  | 'own-account'
  | 'generic';

const BY_CODE: Readonly<Record<string, ReferralProblem>> = {
  network: 'network',
  'promotions.disabled': 'disabled',
  'promotions.unavailable': 'unavailable',
  'access.unavailable': 'unavailable',
  'validation.failed': 'check',
  'promotions.referral-program-changed': 'program-changed',
  'promotions.invalid-state': 'program-changed',
  'promotions.tax-ruling-pending': 'tax-ruling',
  'promotions.referral-changed': 'referral-changed',
  'promotions.referral-decided': 'referral-decided',
  'promotions.referral-not-reopenable': 'not-reopenable',
  'promotions.not-found': 'referral-decided',
  'promotions.own-account': 'own-account',
};

export const referralProblemOf = (failure: ApiFailure): ReferralProblem =>
  BY_CODE[failure.code] ?? (failure.status === 403 ? 'denied' : 'generic');
