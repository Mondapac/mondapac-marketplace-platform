import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { Payout, PayoutItem, PayoutSplit, PayoutState } from '../../domain/payout';

/** A payout with the seller orders it takes. */
export interface PayoutWithItems {
  readonly payout: Payout;
  readonly items: readonly PayoutItem[];
}

/** Newest first; the cursor is the last row of the previous page. */
export interface PayoutPage {
  readonly limit: number;
  readonly after: { readonly createdAt: Temporal.Instant; readonly id: Id<'Payout'> } | null;
}

/** What a seller's payouts already hold, for working out the next one. */
export interface SellerPayoutPosition {
  /** Seller orders in an item that has not ended without paying, with what that item takes. */
  readonly itemAmounts: ReadonlyMap<Id<'SellerOrder'>, bigint>;
  /** Of those, the amounts in payouts that count as paid out (instructing, instructed, paid, netted). */
  readonly takenAmounts: ReadonlyMap<Id<'SellerOrder'>, bigint>;
  /** The sum of `netted` over the payouts that count as paid out: receivable the platform took back. */
  readonly nettedTotal: bigint;
  /** The part of it that was given back (`netted` below zero), as a positive sum. */
  readonly givenBack: bigint;
  /**
   * By currency, what late transfers left the seller owing: transfers that arrived after their payout
   * ended as not sent, less what Stripe took back of them. No order or payout above knows it.
   */
  readonly lateTransfers: ReadonlyMap<string, bigint>;
  /** Whether the seller has ever been paid (a PAID payout): the first payout waits for an admin. */
  readonly hasPaid: boolean;
}

/** The transfer that arrived after its payout ended as not sent, as the journal holds it. */
export interface LateTransfer {
  readonly transferExecutionId: string;
  readonly amount: bigint;
  /** What Stripe took back of it so far, and in how many steps. */
  readonly returned: bigint;
  readonly returns: number;
  readonly postedAt: Temporal.Instant;
}

/** A payout given up as not sent after its key was fenced. */
export interface FencedPayout {
  readonly id: Id<'Payout'>;
  readonly slotAt: Temporal.Instant;
  readonly endedAt: Temporal.Instant;
  /** When its transfer, which arrived after all, was posted as money the seller owes; or null. */
  readonly postedAt: Temporal.Instant | null;
}

/** One state a payout entered, as the database recorded it. */
export interface PayoutStep {
  readonly state: PayoutState;
  readonly at: Temporal.Instant;
  /** The admin who approved the payout, for that step; null for a step of the system. */
  readonly admin: Id<'Account'> | null;
  /** Why the payout ended without paying, for that step. */
  readonly code: string | null;
}

/** A part of a split that was voided, and the place in {@link PayoutRepository.listVoidedParts}. */
export interface VoidedPart {
  readonly payoutId: Id<'Payout'>;
  readonly voidedAt: Temporal.Instant;
  readonly aboveLimit: boolean;
}

/**
 * The payouts of one Market (`commission_payouts.payouts` and `payout_items`). The database holds
 * the rules (a guard trigger on the transitions, one live payout per seller, items add up); the
 * methods here only read and make the writes the application role is granted.
 */
export interface PayoutRepository {
  /** Inserts the payout with its items in the open unit. */
  insert(market: MarketContext, payout: Payout, items: readonly PayoutItem[]): Promise<void>;

  find(market: MarketContext, id: Id<'Payout'>): Promise<Payout | null>;

  findWithItems(market: MarketContext, id: Id<'Payout'>): Promise<PayoutWithItems | null>;

  /** How many seller orders the payout holds. */
  countItems(market: MarketContext, id: Id<'Payout'>): Promise<number>;

  /** Whether the commission of the payout has its tax invoice (tax 3.5). */
  hasCommissionInvoice(market: MarketContext, id: Id<'Payout'>): Promise<boolean>;

  /** The payout payments' transfer id was written to. */
  findByTransferExecution(
    market: MarketContext,
    transferExecutionId: string,
  ): Promise<Payout | null>;

  /**
   * The payout that keeps a new one out: the seller's live one (pending, awaiting approval, approved
   * or instructing), else the next queued part of a split, else null.
   */
  findLive(market: MarketContext, sellerId: Id<'Seller'>): Promise<Payout | null>;

  /** Every part of a split with its seller orders, by part number. */
  findSplit(market: MarketContext, splitId: PayoutSplit['id']): Promise<readonly PayoutWithItems[]>;

  /**
   * Whether a part of the seller's latest split was voided, not sent or failed, and no payout an
   * admin approved has been paid since: what is left of it is never paid without an admin. A split
   * whose parts are on their way is not stopped.
   */
  hasStoppedSplit(market: MarketContext, sellerId: Id<'Seller'>): Promise<boolean>;

  /**
   * Parts voided since `since`, the oldest first, in pages that start after `after`. Payments must
   * never send those above the limit.
   */
  listVoidedParts(
    market: MarketContext,
    since: Temporal.Instant,
    after: VoidedPart | null,
    limit: number,
  ): Promise<readonly VoidedPart[]>;

  /**
   * Writes the change from `before` to `after` if the stored row is still `before` (state and
   * version): the state, the approval with its reason, the transfer id, the outcome and the clocks. False when it
   * moved meanwhile. The database refuses a transition the state machine does not have.
   */
  change(market: MarketContext, before: Payout, after: Payout): Promise<boolean>;

  position(market: MarketContext, sellerId: Id<'Seller'>): Promise<SellerPayoutPosition>;

  /** The late transfer posted to this payout; null when there is none. */
  findLateTransfer(market: MarketContext, payoutId: Id<'Payout'>): Promise<LateTransfer | null>;

  /** The late transfers of these payouts, by payout. */
  lateTransfersOf(
    market: MarketContext,
    payoutIds: readonly Id<'Payout'>[],
  ): Promise<ReadonlyMap<Id<'Payout'>, LateTransfer>>;

  /** What the seller's payouts made after `after` that count as paid out kept back and sent. */
  countedSince(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    after: Temporal.Instant,
  ): Promise<readonly { readonly netted: bigint; readonly transfer: bigint }[]>;

  /** These payouts, those that exist, in no order. */
  findMany(market: MarketContext, ids: readonly Id<'Payout'>[]): Promise<readonly Payout[]>;

  /** The payouts with a posting in `[from, to)`: their money moved then. */
  idsPostedIn(
    market: MarketContext,
    from: Temporal.Instant,
    to: Temporal.Instant,
  ): Promise<readonly Id<'Payout'>[]>;

  /** The payouts that ended as not sent since `since`. */
  idsNotSentSince(market: MarketContext, since: Temporal.Instant): Promise<readonly Id<'Payout'>[]>;

  /**
   * Posts the whole transfer of a payout that ended as not sent, as money the seller now owes. The
   * journal takes it once per payout and once per transfer. Under the seller's cursor lock.
   */
  postLateTransfer(
    market: MarketContext,
    payout: Payout,
    transferExecutionId: string,
    at: Temporal.Instant,
  ): Promise<void>;

  /** Posts `amount` more of `late` as taken back by Stripe. Under the seller's cursor lock. */
  postLateReturn(
    market: MarketContext,
    payout: Payout,
    late: LateTransfer,
    amount: bigint,
    at: Temporal.Instant,
  ): Promise<void>;

  /** Payouts in these states, oldest change first. */
  listByState(
    market: MarketContext,
    states: readonly PayoutState[],
    limit: number,
  ): Promise<readonly Payout[]>;

  /** Approved payouts in the order they are paid: the earliest slot first, then the earliest made. */
  listApprovedBySlot(market: MarketContext, limit: number): Promise<readonly Payout[]>;

  /** The seller's payout made last, whatever its state. */
  findNewest(market: MarketContext, sellerId: Id<'Seller'>): Promise<Payout | null>;

  /** The seller's payouts whose key was fenced (`payout-unwound`), the newest first. */
  listFenced(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    limit: number,
  ): Promise<readonly FencedPayout[]>;

  /** What the payout went through, the first state first. The database writes it, never the app. */
  listHistory(market: MarketContext, payoutId: Id<'Payout'>): Promise<readonly PayoutStep[]>;

  /** The sum of `transfer` of the payouts being sent: money the platform's balance may still hold. */
  sumInstructing(market: MarketContext, currency: string): Promise<bigint>;

  /** The Market's payouts newest first, all or one state. */
  list(
    market: MarketContext,
    filter: { readonly state: PayoutState | null },
    page: PayoutPage,
  ): Promise<readonly Payout[]>;

  /** One seller's payouts newest first, without the `hidden` states. */
  listForSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    hidden: readonly PayoutState[],
    page: PayoutPage,
  ): Promise<readonly Payout[]>;

  /** The sum of `transfer` of payouts that went to payments since `since` (instructed or paid). */
  sumTransferredSince(market: MarketContext, since: Temporal.Instant): Promise<bigint>;
}

export const PAYOUT_REPOSITORY = Symbol('PAYOUT_REPOSITORY');
