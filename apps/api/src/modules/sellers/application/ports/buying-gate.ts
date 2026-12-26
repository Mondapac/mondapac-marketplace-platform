import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { BuyingClosedReason, BuyingGateFacts } from '../../domain/buying-gate';

// The ports of the buying gate (ADR-0073 decision 3; tax section PR 0.6).

/** Reads what the gate knows of many sellers at one instant, in the open unit. */
export interface BuyingGateReader {
  /**
   * The period in force at `at` with its standing for the approved business number. A seller without
   * an approved file or a period then, of another Market or unknown is absent. At most 100 ids.
   */
  factsAt(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
    at: Temporal.Instant,
  ): Promise<ReadonlyMap<Id<'Seller'>, BuyingGateFacts>>;
}

/** The Market's rules of the gate: the one place they are read, so a setting can replace a value. */
export interface BuyingGatePolicy {
  /** Whether the gate closes anybody: true unless the Market's configuration says off. */
  enforced(market: MarketContext): boolean;
  /**
   * Whether a later difference with the register closes a settled seller once its deadline has passed
   * (ADR-0073 decision 3.8); false: it only warns. Asked outside any unit.
   * Never throws: an adapter that cannot read its value answers the last good one or `false`, because a
   * fault here would close every approved seller.
   */
  differenceCloses(context: CallContext): Promise<boolean>;
}

/**
 * Whether the tax adviser confirmed how sellers who are not registered may sell (topic
 * `unregistered-sellers`, ADR-0073 decision 4). `tax` owns the answer and imports `sellers`, so
 * `sellers` declares the port and never imports `tax` (decision 3.5). Asked outside any unit. No
 * answer is `false`; a fault throws. `sellingEligibility` then takes it as "not open" for a request,
 * and jobs retry, so a fault never closes a registered seller and is never announced.
 */
export interface UnregisteredSellersTopic {
  isOpen(context: CallContext): Promise<boolean>;
}

/** The last state the sweep saw of a seller; a seller without a row is open. */
export interface BuyingGateState {
  readonly reason: BuyingClosedReason | null;
  readonly version: number;
}

/** The states behind `sellers.buying-gate-changed.v1`. Every method runs in the open unit. */
export interface BuyingGateStateRepository {
  /** The next approved sellers after `after`, in id order. */
  approvedAfter(
    market: MarketContext,
    after: Id<'Seller'> | null,
    limit: number,
  ): Promise<readonly Id<'Seller'>[]>;
  statesOf(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, BuyingGateState>>;
  /** Writes `state` over the version before it; false when another run was first. */
  save(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    state: BuyingGateState,
    at: Temporal.Instant,
  ): Promise<boolean>;
}

export const BUYING_GATE_READER = Symbol('BUYING_GATE_READER');
export const BUYING_GATE_POLICY = Symbol('BUYING_GATE_POLICY');
export const BUYING_GATE_STATES = Symbol('BUYING_GATE_STATES');
export const UNREGISTERED_SELLERS_TOPIC = Symbol('UNREGISTERED_SELLERS_TOPIC');
