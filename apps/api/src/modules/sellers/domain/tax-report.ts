import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import { localDateOf } from './effective-period';
import { EARLIEST_EFFECTIVE_FROM, type TaxRefused } from './tax-registration';

// What an approved seller says about its own indirect-tax registration after the approval (ADR-0073
// decision 2.6; tax section PR 4.1). A report has no effect on money: it becomes a period, or settles
// the one in force, only when the business register agrees or an admin records it with evidence.

/** `matched`: the register agreed. `recorded`: an admin recorded the same answer with evidence. */
export const TAX_REPORT_STATUSES = [
  'open',
  'matched',
  'recorded',
  'turned-down',
  'withdrawn',
] as const;
export type TaxReportStatus = (typeof TAX_REPORT_STATUSES)[number];

/** Why an admin turned a report down. A closed list: the seller reads it in its own language. */
export const TAX_REPORT_REFUSALS = ['no-document', 'document-unclear', 'other-status'] as const;
export type TaxReportRefusal = (typeof TAX_REPORT_REFUSALS)[number];

/** Each report may ask the register once, so a seller cannot spend the Market's daily calls. */
export const TAX_REPORTS_PER_DAY = 3;

export interface TaxReport {
  readonly id: Id<'TaxReport'>;
  readonly sellerId: Id<'Seller'>;
  readonly registered: boolean;
  /** The local date the seller gave, in `zone`; null when it says that the answer in force is right. */
  readonly effectiveFromLocal: Temporal.PlainDate | null;
  readonly zone: string;
  readonly accountId: Id<'Account'>;
  readonly createdAt: Temporal.Instant;
  readonly status: TaxReportStatus;
  /** Set exactly for a report that was turned down. */
  readonly refusal: TaxReportRefusal | null;
  readonly closedAt: Temporal.Instant | null;
  readonly version: number;
}

/** How an open report ends. */
export type TaxReportClosing =
  | { readonly status: Exclude<TaxReportStatus, 'open' | 'turned-down'>; readonly refusal: null }
  | { readonly status: 'turned-down'; readonly refusal: TaxReportRefusal };

/**
 * Whether a report may be made. `current` is the answer in force (null: none) and `settled` whether it
 * is settled without a difference: then there is nothing to say about it. A changed answer names the
 * day it changed, today at the latest; the same answer, or a first "no", has no day.
 */
export function checkTaxReport(
  report: { readonly registered: boolean; readonly effectiveFrom: Temporal.PlainDate | null },
  current: { readonly registered: boolean; readonly settled: boolean } | null,
  now: Temporal.Instant,
  zone: string,
): Result<void, TaxRefused> {
  const { registered, effectiveFrom: from } = report;
  const same = current?.registered === registered;
  if (same && current.settled) return err({ code: 'tax.registration-unchanged' });
  const dated = !same && (registered || current !== null);
  if (!dated) return from === null ? ok(undefined) : err({ code: 'tax.effective-from-unexpected' });
  if (from === null) return err({ code: 'tax.effective-from-required' });
  if (Temporal.PlainDate.compare(from, EARLIEST_EFFECTIVE_FROM) < 0) {
    return err({ code: 'tax.effective-from-range' });
  }
  return Temporal.PlainDate.compare(from, localDateOf(now, zone)) > 0
    ? err({ code: 'tax.effective-from-future' })
    : ok(undefined);
}
