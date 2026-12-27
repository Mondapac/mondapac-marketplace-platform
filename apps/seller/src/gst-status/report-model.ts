import type { ApiFailure } from '../api/client.ts';
import type { GstAnswer } from './types.ts';

export interface ReportForm {
  readonly registered: boolean | null;
  /** `YYYY-MM-DD` or empty. */
  readonly from: string;
}

/** The first day the API takes. */
export const EARLIEST_DAY = '1970-01-01';

export const EMPTY_REPORT: ReportForm = { registered: null, from: '' };

/** A changed status names the day it changed; the status in force, or a first "no", has no day. */
export const asksDate = (current: GstAnswer | null, registered: boolean | null): boolean =>
  registered !== null && registered !== current?.registered && (registered || current !== null);

/** Message keys under `gst-status.field`; the API decides every rule again. */
export type ReportErrors = Readonly<Partial<Record<'registered' | 'from', string>>>;

export function reportErrorsOf(
  form: ReportForm,
  current: GstAnswer | null,
  today: string,
): ReportErrors {
  if (form.registered === null) return { registered: 'choose' };
  if (form.registered === current?.registered && current.state === 'settled') {
    return { registered: 'unchanged' };
  }
  if (!asksDate(current, form.registered)) return {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.from)) return { from: 'date-missing' };
  if (form.from < EARLIEST_DAY) return { from: 'date-wrong' };
  return form.from > today ? { from: 'date-future' } : {};
}

export interface ReportProblem {
  /** Under `gst-status.field`: it belongs to a field of the form. */
  readonly field?: ReportErrors;
  /** Under `gst-status.error`. */
  readonly key?: string;
  /** The page is out of date: it is read again. */
  readonly reload: boolean;
}

const BY_CODE: Readonly<Record<string, string>> = {
  'tax-report.open-exists': 'open-exists',
  'tax-report.not-open': 'not-open',
  'tax-report.too-many': 'too-many',
  'conflict.stale': 'stale',
  'request.throttled': 'throttled',
  'access.denied': 'denied',
};

export function reportProblemOf(failure: ApiFailure): ReportProblem {
  if (failure.code === 'tax.registration-unchanged') {
    return { field: { registered: 'unchanged' }, reload: true };
  }
  if (failure.details?.fields?.some((field) => field.path === 'effectiveFrom') === true) {
    return { field: { from: 'date-wrong' }, reload: false };
  }
  const key = BY_CODE[failure.code] ?? 'unavailable';
  return { key, reload: ['open-exists', 'not-open', 'stale'].includes(key) };
}
