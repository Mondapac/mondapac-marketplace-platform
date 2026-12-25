import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { localDateOf } from './effective-period';
import { EARLIEST_EFFECTIVE_FROM } from './tax-registration';

/**
 * The seller's own answer to "are you registered for the indirect tax of this Market?" (ADR-0071
 * decision 4): no, or yes from a local date. It belongs to the draft and to the submitted revision
 * and is not a tax period: the period is written once, when the application is approved.
 */
export interface TaxAnswer {
  readonly registered: boolean;
  /** The local date the registration started; set exactly when `registered`. */
  readonly effectiveFrom: Temporal.PlainDate | null;
}

/** The answer as a revision keeps it: with the IANA zone the date is read in (ADR-0005). */
export interface SubmittedTaxAnswer extends TaxAnswer {
  readonly zone: string;
}

export type TaxAnswerRefused =
  | { readonly code: 'tax.effective-from-required' }
  | { readonly code: 'tax.effective-from-unexpected' }
  | { readonly code: 'tax.effective-from-range' }
  | { readonly code: 'tax.effective-from-future' };

/**
 * Whether the answer may stand on the day `now` is in `zone`: a yes has a date from 1970 on and not
 * after that day, a no has none. A registration that has not started yet is a no until it starts.
 */
export function checkTaxAnswer(
  answer: TaxAnswer,
  now: Temporal.Instant,
  zone: string,
): Result<void, TaxAnswerRefused> {
  const { registered, effectiveFrom } = answer;
  if (!registered) {
    return effectiveFrom === null ? ok(undefined) : err({ code: 'tax.effective-from-unexpected' });
  }
  if (effectiveFrom === null) return err({ code: 'tax.effective-from-required' });
  if (Temporal.PlainDate.compare(effectiveFrom, EARLIEST_EFFECTIVE_FROM) < 0) {
    return err({ code: 'tax.effective-from-range' });
  }
  if (Temporal.PlainDate.compare(effectiveFrom, localDateOf(now, zone)) > 0) {
    return err({ code: 'tax.effective-from-future' });
  }
  return ok(undefined);
}

export function sameTaxAnswer(a: TaxAnswer | null, b: TaxAnswer | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.registered !== b.registered) return false;
  if (a.effectiveFrom === null || b.effectiveFrom === null) {
    return a.effectiveFrom === b.effectiveFrom;
  }
  return Temporal.PlainDate.compare(a.effectiveFrom, b.effectiveFrom) === 0;
}
