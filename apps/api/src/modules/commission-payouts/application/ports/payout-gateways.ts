import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { AboveLimitReason } from '../../domain/payout';

// What the payout run asks of other modules, as this module needs it. The adapters in
// infrastructure bind these to the `sellers` and `payments` facades; every answer that is not a
// clear one is `'unavailable'` and the caller retries later, never decides on it.

/** A seller's operating zone as the run reads it. */
export interface SellerZone {
  readonly zone: string;
  /** The draft's zone, not yet carried by an approved revision: never used to pay on. */
  readonly provisional: boolean;
}

/** `sellers`: where the seller is, and whether the seller may sell (so be paid) at all. */
export interface SellerPayoutAccess {
  /** A seller with no zone is absent from the map. */
  zones(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, SellerZone> | 'unavailable'>;

  /** `sellingEligibility` of the system actor; anything not a clear yes is false. */
  eligible(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, boolean> | 'unavailable'>;
}

export const SELLER_PAYOUT_ACCESS = Symbol('COMMISSION_PAYOUTS_SELLER_PAYOUT_ACCESS');

/**
 * Conditions 5 and 6 of design 4.6: every owner of the seller has an active second factor (`identity`),
 * and the business register confirmed the seller's number not long ago (`sellers`). The first that fails
 * is the block reason. A failed read throws, so that the run alerts instead of skipping in silence.
 */
export interface PayoutPrerequisites {
  check(context: CallContext, sellerId: Id<'Seller'>): Promise<PrerequisiteAnswer>;
  /** Real payouts are not open on this server, for no seller (ADR-0086 decision 4). */
  notOpen(): boolean;
}

export type PrerequisiteAnswer =
  'ok' | 'second-factor-required' | 'business-id-recheck' | 'not-open' | 'unavailable';

export const PAYOUT_PREREQUISITES = Symbol('COMMISSION_PAYOUTS_PAYOUT_PREREQUISITES');

export type TransferRefusal = string;

export type InstructAnswer =
  | { readonly kind: 'accepted'; readonly transferExecutionId: string }
  | { readonly kind: 'refused'; readonly code: TransferRefusal };

export type TransferStateName =
  'none' | 'reserved' | 'sending' | 'executed' | 'refused' | 'abandoned' | 'failed';

export interface TransferLookup {
  readonly instructionKey: string;
  readonly state: TransferStateName;
  readonly transferExecutionId: string | null;
  /** What payments holds under the key; null when it holds no transfer (none, a tombstone). */
  readonly amountMinor: bigint | null;
  readonly currency: string | null;
  /** True on a `refused` one that Stripe refused because the platform's balance was too low. */
  readonly balanceTooLow?: boolean;
  /** What Stripe has reported as taken back of it so far. */
  readonly reversedMinor: bigint;
}

/** A transfer payments stores, found by its own id. */
export interface StoredTransfer {
  /** What it was asked for under: the id of a payout. */
  readonly instructionKey: string;
  readonly state: TransferStateName;
  /** Null for a tombstone, as are the amount and the currency. */
  readonly sellerId: string | null;
  readonly amountMinor: bigint | null;
  readonly currency: string | null;
  /** What Stripe has reported as taken back of it so far. */
  readonly reversedMinor: bigint;
}

export type AbandonAnswer =
  | { readonly kind: 'abandoned' }
  | { readonly kind: 'still-abandoned' }
  | { readonly kind: 'already-sent'; readonly transferExecutionId: string }
  | { readonly kind: 'in-flight' };

/** The platform's own money at Stripe in the Market's currency, minor units. */
export interface PlatformBalance {
  readonly currency: string;
  /** What transfers can use now; below zero when the platform owes Stripe. */
  readonly availableMinor: bigint;
  /** What Stripe has not made available yet. */
  readonly pendingMinor: bigint;
  readonly readAt: Temporal.Instant;
}

export type PermitAnswer =
  | { readonly kind: 'granted' }
  /** The seller has no payout account money can go to now. */
  | { readonly kind: 'account-not-ready' }
  /** The admin may not permit a transfer above the limit. */
  | { readonly kind: 'not-allowed' }
  /** No fresh two-step code for this very approval. */
  | {
      readonly kind: 'step-up';
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
    };

/**
 * `payments`: the money leaves the platform here, and only here. Rule `system` on each, except
 * `permitAboveLimit` and `lastAccountChange`, which an admin asks.
 */
export interface PaymentsPayouts {
  /** Whether Stripe can pay each seller now (stored state). A seller not in the map is not ready. */
  readiness(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, boolean> | 'unavailable'>;

  /** At most once per key: `'unavailable'` means unknown, never "not sent". */
  instruct(
    context: CallContext,
    request: {
      readonly instructionKey: string;
      readonly sellerId: Id<'Seller'>;
      readonly amountMinor: bigint;
      readonly currency: string;
      readonly reference: string;
    },
  ): Promise<InstructAnswer | 'unavailable'>;

  lookup(
    context: CallContext,
    instructionKeys: readonly string[],
  ): Promise<readonly TransferLookup[] | 'unavailable'>;

  /** The stored transfer with this id; null when payments has none in this Market. */
  transferOf(
    context: CallContext,
    transferExecutionId: string,
  ): Promise<StoredTransfer | null | 'unavailable'>;

  abandon(context: CallContext, instructionKey: string): Promise<AbandonAnswer | 'unavailable'>;

  /** The platform's balance now. `'unavailable'` means unknown, never "empty". */
  platformBalance(context: CallContext): Promise<PlatformBalance | 'unavailable'>;

  /**
   * The admin of the context lets the one transfer of this key, seller and amount go above the
   * limit. payments checks its own permission and the two-step code given for `proofSubject`; the
   * code is not spent. Never inside a unit.
   */
  permitAboveLimit(
    context: CallContext,
    request: {
      readonly instructionKey: string;
      readonly sellerId: Id<'Seller'>;
      readonly amountMinor: bigint;
      readonly currency: string;
      readonly reason: AboveLimitReason;
      readonly proofSubject: string;
    },
  ): Promise<PermitAnswer | 'unavailable'>;

  /** Whether the seller's payout account changed after `since`. */
  accountChangedSince(
    context: CallContext,
    sellerId: Id<'Seller'>,
    since: Temporal.Instant,
  ): Promise<boolean | 'unavailable'>;

  /** When the seller's payout account last changed; null when it never did. For the admin's view. */
  lastAccountChange(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Temporal.Instant | null | 'unavailable'>;
}

export const PAYMENTS_PAYOUTS = Symbol('COMMISSION_PAYOUTS_PAYMENTS_PAYOUTS');

/** The Market's limits on one transfer, for the admin's view (Market config of payments). */
export interface TransferLimitsView {
  readonly maxTransferMinor: bigint;
  readonly dailyAlertMinor: bigint;
  readonly currency: string;
  /** How long a send may be in flight at payments; commission-payouts' timeout is a multiple of it. */
  readonly sendLeaseSeconds: number;
}

export interface PayoutPolicy {
  /** Null when the Market has no payments config. */
  limits(market: MarketContext): TransferLimitsView | null;
  /** The Market's IANA zone, for "today" in the admin's daily total. */
  marketTimeZone(market: MarketContext): string;
}

export const PAYOUT_POLICY = Symbol('COMMISSION_PAYOUTS_PAYOUT_POLICY');
