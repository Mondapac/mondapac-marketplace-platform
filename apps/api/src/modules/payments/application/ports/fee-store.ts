import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { FeeCharge, FeeKind, FeeReadState } from '../../domain/fee-charge';

/** What a fee is read of: an order's payment (subject = the order) or a dispute. */
export interface FeeSubject {
  readonly kind: FeeKind;
  readonly subjectId: string;
}

/** One row of `payments.fee_reads`. */
export interface FeeRead extends FeeSubject {
  readonly orderId: string;
  /** pi_... or dp_.../du_...; null only when the order never kept its PaymentIntent. */
  readonly providerRef: string | null;
  readonly state: FeeReadState;
  readonly attempts: number;
}

export type NewFeeRead = Omit<FeeRead, 'state' | 'attempts'>;

/** A row the worker can read: it always has its Stripe id. */
export type DueFeeRead = FeeRead & { readonly providerRef: string };

/** Where the pass over ordering's captured payments stands. */
export interface FeeBackfill {
  readonly windowFrom: Temporal.Instant | null;
  readonly windowTo: Temporal.Instant;
  readonly after: string | null;
  readonly finishedAt: Temporal.Instant | null;
}

/**
 * `payments.fee_charges`, `payments.fee_reads` and `payments.fee_backfill` of one Market. Runs
 * inside the caller's unit of work.
 */
export interface FeeStore {
  /**
   * Queues what is not queued yet, due at `at`; a subject already there is left as it is. One
   * without a Stripe id is stored `failed`. Returns how many rows are new.
   */
  enqueue(
    market: MarketContext,
    reads: readonly NewFeeRead[],
    at: Temporal.Instant,
  ): Promise<number>;

  /** The pending reads due at `now`, the longest waiting first. */
  due(market: MarketContext, now: Temporal.Instant, limit: number): Promise<DueFeeRead[]>;

  /** Takes one attempt when the row is still pending at `expectedAttempts`; false otherwise. */
  claim(
    market: MarketContext,
    subject: FeeSubject,
    expectedAttempts: number,
    nextAttemptAt: Temporal.Instant,
  ): Promise<boolean>;

  /** Marks a subject read, whatever it was before; false when it was read already. */
  markRead(market: MarketContext, subject: FeeSubject, at: Temporal.Instant): Promise<boolean>;

  /** Queues a read subject again from its first attempt, due at `at`; false when it was not read. */
  reopen(market: MarketContext, subject: FeeSubject, at: Temporal.Instant): Promise<boolean>;

  /** Gives a pending subject up; false when it is not pending any more. */
  markFailed(market: MarketContext, subject: FeeSubject): Promise<boolean>;

  /** Stores a fee; `duplicate` when its balance transaction is stored already. */
  insertCharge(market: MarketContext, charge: FeeCharge): Promise<'inserted' | 'duplicate'>;

  /** The fees of these orders, oldest first. */
  chargesOfOrders(market: MarketContext, orderIds: readonly string[]): Promise<FeeCharge[]>;

  /** The fees with these ids of ours or of Stripe's balance transactions. */
  chargesNamed(
    market: MarketContext,
    names: { readonly ids: readonly string[]; readonly providerRefs: readonly string[] },
  ): Promise<FeeCharge[]>;

  /** The fees Stripe took in `[from, to)`, by that time and then by id, after `after`. */
  chargesIn(
    market: MarketContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    after: { readonly at: Temporal.Instant; readonly id: string } | null,
    limit: number,
  ): Promise<FeeCharge[]>;

  /** The reads of these orders, in no order. */
  readsOfOrders(market: MarketContext, orderIds: readonly string[]): Promise<FeeRead[]>;

  findBackfill(market: MarketContext): Promise<FeeBackfill | null>;

  /**
   * Starts the pass over `window` after the one that ended at `previous` (null: the first one);
   * false when another run started it.
   */
  startBackfill(
    market: MarketContext,
    previous: Temporal.Instant | null,
    window: { readonly from: Temporal.Instant | null; readonly to: Temporal.Instant },
    at: Temporal.Instant,
  ): Promise<boolean>;

  /** Moves the pass from `current` to `after`, or ends it (`after` null); false when it moved. */
  advanceBackfill(
    market: MarketContext,
    current: FeeBackfill,
    after: string | null,
    at: Temporal.Instant,
  ): Promise<boolean>;
}

export const FEE_STORE = Symbol('FEE_STORE');
