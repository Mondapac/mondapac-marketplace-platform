import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { FreeDeliveryReason } from '../../domain/delivery-cost';
import type {
  DeliveryGroup,
  DeliveryLoss,
  DeliveryRoute,
  UnplacedCharges,
} from '../../domain/delivery-report';
import type { MarketDay } from '../../domain/facts';
import type { DayRange } from '../../domain/period';

/** Which deliveries a read sums: the Market's currency and an inclusive range of paid days. */
export interface DeliveryScope {
  readonly currency: string;
  readonly range: DayRange;
}

export interface FreeDeliveryGroup {
  /** Null for an order placed before the reason was recorded. */
  readonly reason: FreeDeliveryReason | null;
  readonly deliveries: number;
  readonly amount: bigint;
}

/**
 * The sums behind the delivery cost report, over `reporting.delivery_costs`. Every method runs
 * inside the caller's unit and is scoped to its Market. Each is one statement of its own, so a
 * delivery written between two of them can be in one and not yet in the other.
 */
export interface DeliveryReportReader {
  /** One group per cost status. */
  totals(market: MarketContext, scope: DeliveryScope): Promise<readonly DeliveryGroup<null>[]>;
  byDay(market: MarketContext, scope: DeliveryScope): Promise<readonly DeliveryGroup<MarketDay>[]>;
  byRoute(
    market: MarketContext,
    scope: DeliveryScope,
  ): Promise<readonly DeliveryGroup<DeliveryRoute>[]>;
  byStore(
    market: MarketContext,
    scope: DeliveryScope,
  ): Promise<readonly DeliveryGroup<Id<'Seller'>>[]>;
  /** The discounted deliveries in the result, by reason. */
  freeDelivery(market: MarketContext, scope: DeliveryScope): Promise<readonly FreeDeliveryGroup[]>;
  /** The quotes of the deliveries in the result whose booked courier was cancelled. */
  cancelledQuotes(market: MarketContext, scope: DeliveryScope): Promise<bigint>;
  /** The disputed charges for no known delivery, on the days of their invoices. */
  unplacedCharges(market: MarketContext, scope: DeliveryScope): Promise<readonly UnplacedCharges[]>;
  /** The deliveries with a result below zero, the largest loss first. */
  biggestLosses(
    market: MarketContext,
    scope: DeliveryScope,
    limit: number,
  ): Promise<readonly DeliveryLoss[]>;
  /** Where the backfill of older deliveries stands; null before it starts. */
  backfill(
    market: MarketContext,
  ): Promise<{ readonly until: Temporal.Instant; readonly finished: boolean } | null>;
}

export const DELIVERY_REPORT_READER = Symbol('reporting.DeliveryReportReader');
