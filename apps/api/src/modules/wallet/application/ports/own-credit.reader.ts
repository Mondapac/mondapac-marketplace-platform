import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CreditMovement, CreditMovementsPage } from '../../contracts/wallet.facade';

/** What a customer is told about their own credit (marketing plan PR 3.9). Runs in the caller's unit. */
export interface OwnCreditReader {
  /**
   * What the customer got and what left them, newest first, at most `page.limit`. An order's credit is
   * one row, when it was really taken; setting it aside and giving it back unused are none.
   */
  movements(
    market: MarketContext,
    accountId: Id<'Account'>,
    page: CreditMovementsPage,
  ): Promise<readonly CreditMovement[]>;
  /** The promo credit taken for orders in `[from, to)`, less what their refunds gave back since. */
  promoSpent(
    market: MarketContext,
    accountId: Id<'Account'>,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ): Promise<bigint>;
}

export const OWN_CREDIT_READER = Symbol('WALLET_OWN_CREDIT_READER');
