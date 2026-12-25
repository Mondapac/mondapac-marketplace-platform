import type { ApiFailure } from '../api/client.ts';

const BY_CODE: Readonly<Record<string, string>> = {
  'validation.failed': 'invalid',
  'settings.conflict': 'conflict',
  'access.denied': 'denied',
  'access.acting-as-refused': 'acting-as',
  'request.csrf': 'csrf',
  'request.throttled': 'throttled',
};

/** The message key (under `order-acceptance-settings.error`) for a failed call. */
export function orderAcceptanceProblemOf(failure: ApiFailure): string {
  const named = BY_CODE[failure.code];
  if (named !== undefined) return named;
  if (failure.status === 429) return 'throttled';
  return failure.status === 503 || failure.status === 0 ? 'unavailable' : 'unknown';
}

/** Whether the API refused a target time longer than its acceptance time. */
export function isTargetFailure(failure: ApiFailure): boolean {
  return (failure.details?.fields ?? []).some((field) => field.code === 'target-within-time');
}

/** Whether the API refused the hours because they do not open before they close. */
export function isHoursOrderFailure(failure: ApiFailure): boolean {
  return (failure.details?.fields ?? []).some((field) => field.code === 'opens-before-closes');
}

/** Whether the API refused the reminder because it is not shorter than the acceptance times. */
export function isReminderFailure(failure: ApiFailure): boolean {
  return (failure.details?.fields ?? []).some((field) => field.code === 'reminder-after-deadline');
}

/** Whether the API refused the special days and the hours a day because together they are too many. */
export function isSpecialPeriodsFailure(failure: ApiFailure): boolean {
  return (failure.details?.fields ?? []).some((field) => field.code === 'too-many-special-periods');
}
