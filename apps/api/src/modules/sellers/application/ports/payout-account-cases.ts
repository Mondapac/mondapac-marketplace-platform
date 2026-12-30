import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  PayoutAccountCase,
  PayoutAccountRule,
  PayoutAccountStanding,
} from '../../domain/payout-account-case';

/** The rule `seller-payout-account` in force now. Asked outside any unit. */
export interface PayoutAccountPolicy {
  /** A Market without the rule does nothing. Throws when it cannot be read. */
  rule(context: CallContext): Promise<PayoutAccountRule>;
}

/** What `payments` and `ordering` know of a seller that may have no payout account. */
export interface PayoutAccountFacts {
  readonly standing: PayoutAccountStanding;
  /** Null: no paid order, or the account is present, so nobody asked. */
  readonly firstPaidAt: Temporal.Instant | null;
}

/** Those facts, for the system actor. Asked outside any unit, at most 100 ids. Throws on a fault. */
export interface PayoutAccountFactsReader {
  factsOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<string, PayoutAccountFacts>>;
}

/** `sellers.payout_account_cases`. Every method runs in the open unit, scoped by the Market. */
export interface PayoutAccountCaseRepository {
  /** The open case of each seller; a seller without one is absent. At most 100 ids. */
  openOf(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, PayoutAccountCase>>;
  /** False: the seller has an open one already. */
  add(market: MarketContext, opened: PayoutAccountCase): Promise<boolean>;
  /** Writes `next` over the version before it; false when it is not open any more, or changed. */
  change(market: MarketContext, next: PayoutAccountCase): Promise<boolean>;
  /** Ends an open case in the version given; false as `change`. */
  close(
    market: MarketContext,
    open: Pick<PayoutAccountCase, 'id' | 'sellerId' | 'version'>,
    at: Temporal.Instant,
  ): Promise<boolean>;
  /** As `close`, and false when the seller was told meanwhile: that stamp raises no version. */
  closeUntold(
    market: MarketContext,
    open: Pick<PayoutAccountCase, 'id' | 'sellerId' | 'version'>,
    at: Temporal.Instant,
  ): Promise<boolean>;
  /** The first mail went out; the first time counts. Nothing when the case has ended. */
  told(
    market: MarketContext,
    open: Pick<PayoutAccountCase, 'id' | 'sellerId'>,
    at: Temporal.Instant,
  ): Promise<void>;
  /** Closes at most `limit` open cases of the Market; answers how many. */
  closeOpen(market: MarketContext, limit: number, at: Temporal.Instant): Promise<number>;
}

export const PAYOUT_ACCOUNT_POLICY = Symbol('SELLERS_PAYOUT_ACCOUNT_POLICY');
export const PAYOUT_ACCOUNT_FACTS = Symbol('SELLERS_PAYOUT_ACCOUNT_FACTS');
export const PAYOUT_ACCOUNT_CASE_REPOSITORY = Symbol('SELLERS_PAYOUT_ACCOUNT_CASE_REPOSITORY');
