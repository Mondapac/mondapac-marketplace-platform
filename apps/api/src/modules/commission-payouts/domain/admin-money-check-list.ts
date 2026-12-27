import type { Id, Temporal } from '@mondapac/shared-kernel';
import type {
  MoneyCheckName,
  MoneyCloseReason,
  MoneySide,
  StoredDifference,
} from './money-check';

// The admin page Money checks (accounting 1.4): the words of its list of differences.

/** Open: to be looked at. Cleared: both sides agree again. Closed: an admin knows the cause. */
export const MONEY_DIFFERENCE_STATUSES = ['open', 'cleared', 'closed'] as const;
export type MoneyDifferenceStatus = (typeof MONEY_DIFFERENCE_STATUSES)[number];
export const MONEY_DIFFERENCE_VIEWS = ['open', 'closed', 'cleared', 'all'] as const;
export type MoneyDifferenceView = (typeof MONEY_DIFFERENCE_VIEWS)[number];

export const MONEY_DIFFERENCE_SORT_KEYS = ['found', 'last-found'] as const;
export interface MoneyDifferenceSort {
  readonly key: (typeof MONEY_DIFFERENCE_SORT_KEYS)[number];
  readonly direction: 'asc' | 'desc';
}

/** The optional columns of the export, in the panel's words. */
export const MONEY_DIFFERENCE_EXPORT_COLUMNS = [
  'seller',
  'stripe-object',
  'last-found',
  'close-reason',
] as const;
export type MoneyDifferenceExportColumn = (typeof MONEY_DIFFERENCE_EXPORT_COLUMNS)[number];

export type MoneyDifferenceRowAction = 'open' | 'close';

export interface MoneyDifferenceFilter {
  readonly status: MoneyDifferenceStatus | null;
  readonly check: MoneyCheckName | null;
  /** The difference's own id, what it is about, or Stripe's object; exact. */
  readonly reference: string | null;
  /** Found at or after `from`, before `to`. */
  readonly from: Temporal.Instant | null;
  readonly to: Temporal.Instant | null;
  readonly sellerIds: readonly Id<'Seller'>[] | null;
}

export interface MoneyDifferenceCursor {
  readonly foundAt: Temporal.Instant;
  readonly id: Id<'MoneyDifference'>;
}

/** A difference as the admin pages show it. */
export interface ListedDifference extends StoredDifference {
  readonly firstDay: Temporal.PlainDate;
  readonly foundAt: Temporal.Instant;
  readonly closedBy: Id<'Account'> | null;
  readonly closeReason: MoneyCloseReason | null;
}

export const statusOf = (
  difference: Pick<StoredDifference, 'goneAt' | 'closedAt'>,
): MoneyDifferenceStatus =>
  difference.closedAt !== null ? 'closed' : difference.goneAt !== null ? 'cleared' : 'open';

/**
 * How much money a difference is about: what is missing between the two sides, or the whole amount
 * when one side does not know it or both say the same amount and something else differs. Null when
 * there is no one figure (nothing could be read, or the currencies differ).
 */
export function amountAtStake(
  ours: MoneySide | null,
  other: MoneySide | null,
): { readonly amountMinor: bigint; readonly currency: string } | null {
  const one = ours ?? other;
  if (one === null) return null;
  const size = (amount: bigint) => (amount < 0n ? -amount : amount);
  if (ours === null || other === null) {
    return { amountMinor: size(one.amountMinor), currency: one.currency };
  }
  if (ours.currency !== other.currency) return null;
  const apart = size(ours.amountMinor - other.amountMinor);
  return {
    amountMinor: apart === 0n ? size(ours.amountMinor) : apart,
    currency: ours.currency,
  };
}
