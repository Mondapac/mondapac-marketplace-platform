import type { MarketContext } from '@mondapac/shared-kernel';
import type { FleetCode } from '../../domain/fleet';

/** The limits of a delivery at this moment, in minor units of the Market currency. */
export interface DeliveryLimitsInForce {
  /**
   * The most the platform absorbs when a booking goes to a dearer fleet than the one the buyer was
   * charged for; 0 when the Market sets none, so every difference alerts.
   */
  readonly fallbackCapMinor: number;
  /** The range a fleet's quote must fall in to be shown and charged; null: the Market sets none. */
  readonly quoteBounds: { readonly minMinor: number; readonly maxMinor: number } | null;
  /** The highest order value of a fleet; a fleet that is absent keeps what it declares. */
  readonly maxOrderValueMinor: ReadonlyMap<FleetCode, bigint>;
}

/** The limits an admin set, else the values of the Market file. */
export interface DeliveryLimits {
  /** Opens a unit of its own. A failed read throws: a delivery is never priced on a guess. */
  inForce(market: MarketContext): Promise<DeliveryLimitsInForce>;
}

export const DELIVERY_LIMITS_READER = Symbol('DELIVERY_LIMITS_READER');
