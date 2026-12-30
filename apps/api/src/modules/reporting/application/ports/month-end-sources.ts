import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { MonthEndWindow } from '../../domain/month-end';
import type {
  MonthEndCheck,
  MonthEndCreditBooks,
  MonthEndSellerBooks,
} from '../../domain/month-end-books';

/**
 * What a month end package needs of other modules, read by the worker as the Market's system actor and
 * outside any unit. A failed read throws: the build is tried again.
 */
export interface MonthEndSources {
  /** The seller ledger and the payouts. Null: more rows than one part of a package holds. */
  sellerBooks(
    context: CallContext,
    window: MonthEndWindow,
    zone: string,
  ): Promise<MonthEndSellerBooks | null>;
  credit(context: CallContext, window: MonthEndWindow, zone: string): Promise<MonthEndCreditBooks>;
  /** Every check of every day of the month: one nobody ran is `not-run`. */
  checks(
    context: CallContext,
    window: MonthEndWindow,
  ): Promise<{
    readonly rows: readonly MonthEndCheck[];
    readonly openDifferences: ReadonlySet<Id<'Seller'>>;
  }>;
  /** The public names of the stores; one without a name is absent. */
  storeNames(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, string>>;
}

export const MONTH_END_SOURCES = Symbol('reporting.MonthEndSources');
