import type { ApiFailure } from '../api/client.ts';

/** How the panel words a refused command: one message id per answer of the API. */
export type PointsProblem =
  | 'network'
  | 'unavailable'
  | 'denied'
  | 'check'
  | 'changed'
  | 'scheduled'
  | 'name-missing'
  | 'not-scheduled'
  | 'notice-off'
  | 'generic';

const BY_CODE: Readonly<Record<string, PointsProblem>> = {
  network: 'network',
  'loyalty.unavailable': 'unavailable',
  'access.unavailable': 'unavailable',
  'validation.failed': 'check',
  'loyalty.program-changed': 'changed',
  'loyalty.shop-points-changed': 'changed',
  'loyalty.change-scheduled': 'scheduled',
  'loyalty.name-missing': 'name-missing',
  'loyalty.not-scheduled': 'not-scheduled',
  'loyalty.loss-notice-off': 'notice-off',
};

export const pointsProblemOf = (failure: ApiFailure): PointsProblem =>
  BY_CODE[failure.code] ?? (failure.status === 403 ? 'denied' : 'generic');

/** What was read is out of date: only loading again helps. */
export const isOutdated = (problem: PointsProblem | null): boolean =>
  problem === 'changed' || problem === 'scheduled' || problem === 'not-scheduled';
