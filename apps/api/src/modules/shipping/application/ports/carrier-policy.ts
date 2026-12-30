import type { MarketContext } from '@mondapac/shared-kernel';
import type { FleetCode, Temperature } from '../../domain/fleet';

/** The size and temperature of a parcel until offers carry their own. */
export interface ParcelDefaults {
  readonly weightGrams: number;
  readonly volumeLitres: number;
  readonly temperature: Temperature;
}

/** A Market's settings of its real-time carrier (Mondapac Drive; the legacy single-carrier section) (`shipping.realTimeCarrier`). */
export interface RealTimeCarrierSettings {
  /** The carrier name the customer and the seller see ("Mondapac Drive"). */
  readonly displayName: string;
  /** The ServiceArea codes the carrier serves. */
  readonly serviceAreas: readonly string[];
  readonly parcel: ParcelDefaults;
  readonly mode: 'on_demand' | 'scheduled';
  /** The range, in minor units of the Market's currency, a live quote must fall in to be charged. */
  readonly quoteBounds: { readonly minMinor: number; readonly maxMinor: number };
}

/**
 * Which city fleets serve which ServiceAreas of a Market (ADR-0060 phase 5): kept in the
 * ServiceArea store and chosen on the admin area page; config/markets keeps every other fleet
 * setting.
 */
export interface FleetAreaCoverage {
  /** The areas a fleet serves; empty when none. */
  areasOf(fleet: string): readonly string[];
}

/** The Market settings the carrier flows read. */
export interface CarrierPolicy {
  /**
   * The real-time carrier of the Market, or null: no settings, or the carrier has no API key or
   * no webhook secret in this Region Stack (fail closed: nothing is booked).
   */
  realTimeCarrier(market: MarketContext): RealTimeCarrierSettings | null;

  /**
   * Whether this server knows which couriers are on and holds their keys. False only just after it
   * started, until both were read once: a courier seen as off then may be on, so a booking waits.
   */
  couriersKnown(market: MarketContext): boolean;

  /** The parcel every booking assumes until offers carry their own sizes. */
  parcelDefaults(market: MarketContext): ParcelDefaults;

  /** The name of a fleet the customer and the seller see ("Mondapac Drive"). */
  fleetDisplayName(market: MarketContext, fleet: FleetCode): string;

  /**
   * The code of the ServiceArea a postcode falls in, whatever its flags; null when none. Throws
   * when the areas cannot be read (never null for it: a fleet limited to trips outside the city
   * areas takes null as "outside"); the caller answers that it is unavailable, to be retried.
   */
  serviceAreaOf(market: MarketContext, postcode: string): Promise<string | null>;

  /**
   * The city areas each fleet serves, from the ServiceArea store (never config/markets). Throws
   * when the store cannot be read; the caller answers that it is unavailable, to be retried.
   */
  fleetCoverageOf(market: MarketContext): Promise<FleetAreaCoverage>;
}

export const CARRIER_POLICY = Symbol('CARRIER_POLICY');
