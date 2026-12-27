import type { CallContext, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { FoundDifference, NotRunReason } from '../../domain/money-check';

/** What one book check found. */
export type BookAnswer =
  | {
      readonly state: 'done';
      /** How many payouts, wallets or rewards were compared. */
      readonly compared: number;
      readonly differences: readonly FoundDifference[];
      /** False when it stopped before the end of the book: there may be more differences. */
      readonly complete: boolean;
    }
  | { readonly state: 'not-run'; readonly reason: NotRunReason };

/** One page of a book, by id. */
export interface BookPage {
  /** How many rows the page held; fewer than asked: the book has ended. */
  readonly read: number;
  readonly last: string | null;
  readonly differences: readonly FoundDifference[];
}

/** This module's own books, read inside the caller's (read-write) unit. It writes nothing. */
export interface MoneyBooksReader {
  /** Payouts by id after `after`, against the seller ledger and the journal of payout money. */
  payouts(
    market: MarketContext,
    after: string | null,
    page: number,
    limit: number,
  ): Promise<BookPage>;

  /** Commission rewards by id after `after`: what each has given against its entries. */
  rewards(
    market: MarketContext,
    after: string | null,
    page: number,
    limit: number,
  ): Promise<BookPage>;
}

/** The store credit books, asked of `wallet` as the system. */
export interface CreditBooks {
  compare(context: CallContext, deadline: Temporal.Instant): Promise<BookAnswer | 'unavailable'>;
}

export const MONEY_BOOKS_READER = Symbol('COMMISSION_PAYOUTS_MONEY_BOOKS_READER');
export const CREDIT_BOOKS = Symbol('COMMISSION_PAYOUTS_CREDIT_BOOKS');
