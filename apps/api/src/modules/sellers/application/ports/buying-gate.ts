import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { BuyingGateFacts, BuyingGateReason } from '../../domain/buying-gate';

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

/** What the law and tax rule `buying-gate` says now (ADR-0073 decisions 3.4 and 3.8, ADR-0076). */
export interface BuyingGateSwitch {
  /** Whether the gate closes anybody. */
  readonly enforced: boolean;
  /** Whether a later difference closes a settled seller after its deadline; false: it only warns. */
  readonly differenceCloses: boolean;
  /** False: the rule could not be read, and this is the last good answer or the safe one. */
  readonly fresh: boolean;
}

/** The one place the rule of the gate is read. */
export interface BuyingGatePolicy {
  /**
   * Asked outside any unit. Never throws, because a fault here would close every approved seller: a rule
   * that cannot be read answers the last good one, else on and "warn". Whoever stores or announces what
   * the gate says does so only with a fresh answer.
   */
  read(context: CallContext): Promise<BuyingGateSwitch>;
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
  readonly reason: BuyingGateReason | null;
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
