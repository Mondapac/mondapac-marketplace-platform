import type { ApiFailure } from '../../api/client.ts';

/** Refusals the page has its own words for (`store-hours.closing.error`). */
const KNOWN: readonly string[] = [
  'before-first',
  'past',
  'too-far',
  'closed-now',
  'closed-too-long',
  'too-little-open-time',
  'claim-term',
];

/** The message key of a refused change of the store's status. */
export function closingProblem(failure: ApiFailure): string {
  if (failure.code === 'store-status.orders-changed') return 'orders-changed';
  if (failure.code === 'conflict.stale') return 'stale';
  if (failure.code === 'access.denied' || failure.code === 'access.acting-as-refused') {
    return 'denied';
  }
  if (failure.code === 'request.csrf') return 'csrf';
  if (failure.status === 429) return 'throttled';
  if (failure.code !== 'validation.failed') return 'unavailable';
  const code = failure.details?.fields?.[0]?.code;
  return code !== undefined && KNOWN.includes(code) ? code : 'check';
}
