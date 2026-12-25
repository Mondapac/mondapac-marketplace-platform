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
  if (failure.code === 'store-hours.switched-off') return 'switched-off';
  if (failure.code === 'request.csrf') return 'csrf';
  if (failure.status === 429) return 'throttled';
  if (failure.code !== 'validation.failed') return 'unavailable';
  const code = failure.details?.fields?.[0]?.code;
  if (code !== undefined && KNOWN.includes(code)) return code;
  return closingField(failure) === 'message' ? 'message' : 'check';
}

const FIELDS = ['firstDate', 'lastDate', 'message'] as const;
export type ClosingField = (typeof FIELDS)[number];

/** The field a refusal is about; null: none of the dialog's fields. */
export function closingField(failure: ApiFailure): ClosingField | null {
  if (failure.code !== 'validation.failed') return null;
  const path = failure.details?.fields?.[0]?.path;
  return FIELDS.find((field) => field === path) ?? null;
}
