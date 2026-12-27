import type { ApiFailure } from '../api/client.ts';
import { todayIn } from '../sales/date-presets.ts';
import type { TaxChangeKind, TaxPeriod } from './tax-registration-types.ts';

/** The two-step action of a change; the key is a text, never a permission. */
export const TAX_CHANGE_PROOF = { actionKey: 'sellers.tax-registration.change' } as const;

export const REASON_MIN = 10;
export const REASON_MAX = 500;
export const MAX_EVIDENCE = 5;
export const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;
export const EVIDENCE_ACCEPT =
  '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp';

/** What the dialog is about: which change, and the answer or period it starts from. */
export interface TaxSubject {
  readonly kind: TaxChangeKind;
  /** The period a correction or a confirmation names; null for the other two. */
  readonly periodId: string | null;
  /** The answer that stands now; null when there is none. */
  readonly registered: boolean | null;
  readonly from: string | null;
  /** The register gives a different answer; a confirmation says so. */
  readonly differs: boolean;
  /** The seller's open report the page shows, sent with the draft; the API refuses another one. */
  readonly reportId?: string | null;
  /** What the seller's open report says; absent when the change does not end one. */
  readonly openReport?: boolean;
  /** The seller's own report the change starts from. */
  readonly reported?: { readonly registered: boolean; readonly from: string | null };
}

export interface TaxForm {
  readonly registered: boolean | null;
  readonly start: 'now' | 'earlier';
  /** `YYYY-MM-DD` or empty. */
  readonly from: string;
  readonly reason: string;
}

export const startForm = (subject: TaxSubject): TaxForm => ({
  registered:
    subject.reported?.registered ??
    (subject.kind === 'change' ? !subject.registered : subject.registered),
  start: subject.kind === 'correct' || subject.reported?.from != null ? 'earlier' : 'now',
  from: subject.reported?.from ?? (subject.kind === 'correct' ? subject.from : null) ?? '',
  reason: '',
});

export type FieldKey = 'registered' | 'from' | 'reason' | 'evidence';
export type FieldErrors = Readonly<Partial<Record<FieldKey, string>>>;

/** Each problem as a message key under `sellers.tax.field`; the API decides every rule again. */
export function fieldErrorsOf(
  subject: TaxSubject,
  form: TaxForm,
  evidence: number,
  today: string,
): FieldErrors {
  const reason = form.reason.trim().length;
  const dated = subject.kind !== 'confirm' && form.start === 'earlier';
  return {
    ...(form.registered === null ? { registered: 'registered-missing' } : {}),
    ...(dated && !/^\d{4}-\d{2}-\d{2}$/.test(form.from)
      ? { from: 'from-missing' }
      : dated && form.from > today
        ? { from: 'from-future' }
        : subject.kind === 'correct' &&
            form.from === subject.from &&
            form.registered === subject.registered
          ? { from: 'nothing-changed' }
          : {}),
    ...(reason < REASON_MIN
      ? { reason: 'reason-short' }
      : reason > REASON_MAX
        ? { reason: 'reason-long' }
        : {}),
    ...(evidence === 0 ? { evidence: 'evidence-missing' } : {}),
  };
}

/** The body of a draft. A correction that keeps the date sends none: the API keeps the stored one. */
export function draftBodyOf(
  subject: TaxSubject,
  form: TaxForm,
  evidenceIds: readonly string[],
): Record<string, unknown> {
  const named = subject.kind === 'correct' || subject.kind === 'confirm';
  const dated =
    subject.kind !== 'confirm' && form.start === 'earlier' && form.from !== subject.from;
  return {
    kind: subject.kind,
    ...(named ? { targetPeriodId: subject.periodId } : {}),
    registered: form.registered,
    ...(dated ? { effectiveFrom: form.from } : {}),
    reason: form.reason.trim(),
    evidenceIds,
    reportId: subject.reportId ?? null,
  };
}

export interface TaxProblem {
  /** A message key under `sellers.tax.error`. */
  readonly key: string;
  /** The page is out of date: it is read again before another try. */
  readonly reload: boolean;
}

const BY_CODE: Readonly<Record<string, string>> = {
  'tax.registration-unchanged': 'unchanged',
  'tax.period-exists': 'stale',
  'tax.period-not-found': 'stale',
  'conflict.stale': 'stale',
  'tax-report.not-open': 'report-closed',
  'tax.draft-not-found': 'expired',
  'tax.period-order': 'order',
  'tax.second-admin-no-step': 'second-admin-no-step',
  'tax.effective-from-future': 'future',
  'tax.effective-from-range': 'range',
  'tax.evidence-not-found': 'evidence-gone',
  'seller-access.wrong-state': 'wrong-state',
  'file.decision-in-progress': 'in-progress',
  'file.not-found': 'not-found',
  'file.incomplete': 'no-number',
  'review.no-register-lookup': 'no-lookup',
  'lookup.limit': 'daily-limit',
  'request.throttled': 'throttled',
  'file.unsupported-type': 'file-type',
  'file.too-large': 'file-size',
  'file.too-many-pixels': 'file-pixels',
  'file.unreadable': 'file-unreadable',
  'file.password-protected': 'file-protected',
  'file.infected': 'file-infected',
  'file.busy': 'file-busy',
  'file.scan-unavailable': 'file-scan',
  'access.denied': 'denied',
  'request.csrf': 'csrf',
  'validation.failed': 'invalid',
};

const RELOAD: readonly string[] = [
  'stale',
  'report-closed',
  'wrong-state',
  'unchanged',
  'in-progress',
  'no-number',
];

export function taxProblemOf(failure: ApiFailure): TaxProblem {
  const key =
    BY_CODE[failure.code] ??
    (failure.status === 413
      ? 'file-size'
      : failure.status === 503 || failure.status === 0
        ? 'unavailable'
        : 'unknown');
  return { key, reload: RELOAD.includes(key) };
}

/** Today on the seller's clock: a period starts on that day at the latest. */
export const sellerToday = (zone: string, now = new Date()): string =>
  todayIn(zone, now) ?? now.toISOString().slice(0, 10);

/** The last instant of a period, so that a period that ends at midnight shows the day before. */
export const lastInstantOf = (period: TaxPeriod): string | null => {
  if (period.validTo === null) return null;
  const end = Date.parse(period.validTo);
  return Number.isNaN(end) ? null : new Date(end - 1).toISOString();
};
