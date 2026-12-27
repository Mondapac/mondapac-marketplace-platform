import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { LedgerKind } from './ledger';

// The Market-wide Ledger page (accounting plan 2.3): every seller's ledger rows as a super list.
// Read only. Sorts, cursor and optional export columns are those of one seller's ledger
// (seller-page-lists.ts); here the seller is a filter.

/**
 * The longest recorded window that counts as bounded: 31 days, so every date choice of the panel
 * fits. A longer one misses the speed target of the lists (docs/design/data/commission-payouts.md
 * 6.3). The two spare hours are for a window that crosses a change to daylight saving time.
 */
export const LEDGER_WINDOW_DAYS = 31;
const WINDOW_MS = (LEDGER_WINDOW_DAYS * 24 + 2) * 3_600_000;

/** Every field is an AND; null leaves it out. */
export interface MarketLedgerFilter {
  /** The seller of the filter, or the sellers a store search found; empty matches nothing. */
  readonly sellerIds: readonly Id<'Seller'>[] | null;
  /** The kinds shown (a direction is a set of kinds); null: every kind, an unknown one included. */
  readonly kinds: readonly LedgerKind[] | null;
  /** An order or seller order id, exact: it matches either. */
  readonly reference: string | null;
  /** Recorded at or after `from`, before `to`. */
  readonly from: Temporal.Instant | null;
  readonly to: Temporal.Instant | null;
  readonly minAmount: bigint | null;
  readonly maxAmount: bigint | null;
}

/** Whether both ends are given and lie at most {@link LEDGER_WINDOW_DAYS} apart. */
export const isShortWindow = (from: Temporal.Instant | null, to: Temporal.Instant | null) =>
  from !== null && to !== null && to.epochMilliseconds - from.epochMilliseconds <= WINDOW_MS;
