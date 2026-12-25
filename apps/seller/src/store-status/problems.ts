import type { ApiFailure } from '../api/client.ts';

/** The message key (`store-status.error`) of a refused change of the store's status. */
export function statusProblem(failure: ApiFailure): string {
  if (failure.code === 'store-status.closed-now') return 'closed-now';
  if (failure.code === 'conflict.stale') return 'stale';
  if (failure.code === 'access.denied' || failure.code === 'access.acting-as-refused') {
    return 'denied';
  }
  if (failure.code === 'store-hours.switched-off') return 'switched-off';
  if (failure.code === 'request.csrf') return 'csrf';
  if (failure.status === 429) return 'throttled';
  const code = failure.details?.fields?.[0]?.code;
  return failure.code === 'validation.failed' && code === 'past-next-opening'
    ? 'past-next-opening'
    : 'unavailable';
}
