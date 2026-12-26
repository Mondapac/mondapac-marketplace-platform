import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { InviteSide, PointEntry, PointsAccount } from '../../domain/ledger';
import type { OrderPoints } from '../../domain/order-points';
import type { ProgramTerms } from '../../domain/program-terms';

/** Why a paid order gave no points. */
export type NothingReason =
  /** The program is off in the Market. */
  | 'PROGRAM_OFF'
  /** The Market's tax answer for platform rewards is missing. */
  | 'TAX_NOT_CONFIRMED'
  /** No published rates were in force when the order was placed. */
  | 'NO_RATES'
  | 'CURRENCY_DIFFERS'
  /** The paid amount of the goods is not known (tax not recorded). */
  | 'AMOUNT_UNKNOWN'
  | 'ACCOUNT_GONE'
  /** Every part was bought in a shop of the buyer. */
  | 'OWN_SHOP'
  | 'BELOW_ONE_POINT';

export type OrderDecision =
  { readonly outcome: 'EARNED' } | { readonly outcome: 'NOTHING'; readonly reason: NothingReason };

/** The place of a waiting part in the walk of the parts to look at. */
export interface DuePart {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly checkAt: Temporal.Instant;
}

/**
 * The points ledger's rows, inside the caller's unit and scoped to its Market. Lock order in every
 * unit: the account, then the order's decision, then its parts and entries.
 */
export interface PointsRepository {
  /** The version in force at an instant. Throws when its rates cannot be read. */
  programAt(market: MarketContext, at: Temporal.Instant): Promise<ProgramTerms | null>;
  /** False when the order was decided before; a decision being written is waited for. */
  decide(
    market: MarketContext,
    orderId: Id<'Order'>,
    decision: OrderDecision,
    now: Temporal.Instant,
  ): Promise<boolean>;
  /** The account, locked until the unit ends; made when `create` and there is none. */
  lockAccount(
    market: MarketContext,
    accountId: Id<'Account'>,
    create: { readonly at: Temporal.Instant } | null,
  ): Promise<PointsAccount | null>;
  /** The account as it is now, not locked. */
  findAccount(market: MarketContext, accountId: Id<'Account'>): Promise<PointsAccount | null>;
  /** The open accounts with points, waiting or usable, by account id from after `after` on. */
  holders(
    market: MarketContext,
    after: Id<'Account'> | null,
    limit: number,
  ): Promise<readonly Id<'Account'>[]>;
  /**
   * The open accounts whose points may end soon, by account id: those with an end written, and with
   * `activeBefore` also those with usable points and nothing on its way that bought nothing since.
   */
  mayEnd(
    market: MarketContext,
    activeBefore: Temporal.Instant | null,
    after: Id<'Account'> | null,
    limit: number,
  ): Promise<readonly PointsAccount[]>;
  /** Whether this side of a rewarded referral has its points. */
  hasInvite(market: MarketContext, referralId: Id<'Referral'>, side: InviteSide): Promise<boolean>;
  /** Writes an account's new state with the entries that led to it. */
  saveMovement(
    market: MarketContext,
    account: PointsAccount,
    entries: readonly PointEntry[],
    now: Temporal.Instant,
  ): Promise<void>;
  addParts(market: MarketContext, parts: readonly OrderPoints[]): Promise<void>;
  /** The buyer's parts of an order and those bought in a month; one that is both comes once. */
  partsOf(
    market: MarketContext,
    accountId: Id<'Account'>,
    of: { readonly orderId: Id<'Order'> | null; readonly month: string | null },
  ): Promise<readonly OrderPoints[]>;
  /** Of these parts, those whose points were all taken back. */
  endedAmong(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<readonly Id<'SellerOrder'>[]>;
  findPart(market: MarketContext, sellerOrderId: Id<'SellerOrder'>): Promise<OrderPoints | null>;
  /** The waiting parts whose `checkAt` is not after `now`, by `checkAt` and id, from `after` on. */
  dueParts(
    market: MarketContext,
    now: Temporal.Instant,
    after: DuePart | null,
    limit: number,
  ): Promise<readonly DuePart[]>;
  /** Of these parts, the ones whose points are final. */
  finalAmong(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<readonly Id<'SellerOrder'>[]>;
  /** Of these orders, the ones nothing was decided on. */
  undecidedAmong(
    market: MarketContext,
    orderIds: readonly Id<'Order'>[],
  ): Promise<readonly Id<'Order'>[]>;
  /** Writes what a settlement moves: `reversed`, `state`, `checkAt` and `settledAt`. */
  savePart(market: MarketContext, part: OrderPoints): Promise<void>;
  /** Ends the waiting parts of an account that closes; answers how many. */
  endWaitingParts(
    market: MarketContext,
    accountId: Id<'Account'>,
    now: Temporal.Instant,
  ): Promise<number>;
}

export const POINTS_REPOSITORY = Symbol('POINTS_REPOSITORY');
