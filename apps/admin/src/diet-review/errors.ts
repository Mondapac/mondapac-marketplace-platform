import type { ApiFailure } from '../api/client.ts';

/** What a refused decision tells the reviewer; `key` is under `diet-review.decide-error`. */
export interface DietDecisionProblem {
  readonly key:
    'stale' | 'gone' | 'own' | 'denied' | 'invalid' | 'csrf' | 'unavailable' | 'unknown';
  /** The row changed or was decided: the reviewer reads it again. */
  readonly reload: boolean;
}

const BY_CODE: Readonly<Record<string, DietDecisionProblem['key']>> = {
  'conflict.stale': 'stale',
  'diet-review.not-open': 'gone',
  'diet-review.not-found': 'gone',
  'diet-review.own-submission': 'own',
  'access.denied': 'denied',
  'validation.failed': 'invalid',
  'request.csrf': 'csrf',
};

export function dietDecisionProblemOf(failure: ApiFailure): DietDecisionProblem {
  const key =
    BY_CODE[failure.code] ??
    (failure.status === 0 || failure.status >= 500 ? 'unavailable' : 'unknown');
  return { key, reload: key === 'stale' || key === 'gone' };
}
