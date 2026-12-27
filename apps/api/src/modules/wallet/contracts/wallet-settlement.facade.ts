import type { CallContext, Id, Money, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/** What a customer is told of the settlement that emptied their wallet. Never a payment reference. */
export interface SettledCreditView {
  readonly customerAccountId: Id<'Account'>;
  /** Promotional credit given up; null when there was none. */
  readonly promo: Money | null;
  /** Credit from refunds, paid back outside the wallet or given up; null when there was none. */
  readonly refund: Money | null;
  readonly refundOutcome: 'paid-back' | 'given-up' | null;
}

/**
 * The settlements of a customer's store credit, for the parts that follow one: the customer's email
 * and the deletion of the account. System callers only.
 */
export interface WalletSettlementFacade {
  /** A settlement that was carried out; null when there is none with this id in the Market. */
  settled(
    context: CallContext,
    settlementId: Id<'WalletCreditSettlement'>,
  ): Promise<Result<SettledCreditView | null, AccessDenied>>;
  /** When the customer's credit was last settled; null when it never was. */
  lastSettledAt(
    context: CallContext,
    customer: Id<'Account'>,
  ): Promise<Result<Temporal.Instant | null, AccessDenied>>;
}

/** Nest token of the {@link WalletSettlementFacade}, provided and exported by `WalletModule`. */
export const WALLET_SETTLEMENT_FACADE = Symbol('WALLET_SETTLEMENT_FACADE');
