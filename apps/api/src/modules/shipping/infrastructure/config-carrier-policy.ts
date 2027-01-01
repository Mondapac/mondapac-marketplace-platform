import type { MarketContext, MarketId } from '@mondapac/shared-kernel';
import type { MarketConfig } from '../../../platform/market-config/market-config';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { ServiceAreaReader } from '../../../platform/market-config/service-area-reader';
import type {
  CarrierPolicy,
  FleetAreaCoverage,
  ParcelDefaults,
  RealTimeCarrierSettings,
} from '../application/ports/carrier-policy';
import { HAZARDOUS_CLASS } from '../domain/delivery-parcel';
import type { FleetCapabilities, FleetCode } from '../domain/fleet';
import type { CourierKeysOf } from './courier-keys';
import { capabilitiesOf, type FleetEntry } from './fleet-config';

/** Whatever the config says: Drive's contract has no field that tells its courier about such goods. */
const DRIVE_REFUSES: readonly string[] = [HAZARDOUS_CLASS];

const DEFAULT_PARCEL: ParcelDefaults = {
  weightGrams: 5000,
  volumeLitres: 20,
  temperature: 'ambient',
};

/** What the people see when a Market names no display name for a fleet. */
export const FLEET_NAMES: Readonly<Record<FleetCode, string>> = {
  mondapac_drive: 'Mondapac Drive',
  uber_direct: 'Uber Direct',
  zoom2u: 'Zoom2u',
  doordash_drive: 'DoorDash Drive',
  auspost: 'Australia Post',
  fake_test: 'Test Fleet',
};

export type RealTimeCarrierConfig = NonNullable<
  NonNullable<MarketConfig['shipping']>['realTimeCarrier']
>;

/**
 * The real-time carrier of a Market from `shipping.realTimeCarrier`, usable only when the carrier's API
 * key and webhook secret are set too, in the panel or on the server (fail closed). Whether it takes
 * new orders is the admin's switch (`SwitchedCarrier`).
 * They are asked for on every call; nothing of a key is kept.
 */
export class ConfigCarrierPolicy implements CarrierPolicy {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly areas: ServiceAreaReader,
    private readonly keysOf: CourierKeysOf,
    /** Whether the carrier takes new orders (the admin's switch). */
    private readonly isOn: (marketId: MarketId) => boolean,
    private readonly known: (marketId: MarketId) => boolean = () => true,
  ) {}

  couriersKnown(market: MarketContext): boolean {
    return this.known(market.marketId);
  }

  /** The raw section, for the adapter: null without settings or keys in the Market. */
  config(marketId: MarketId): RealTimeCarrierConfig | null {
    const settings = this.markets.get(marketId).shipping?.realTimeCarrier;
    return settings === undefined || this.keysOf(marketId) === null ? null : settings;
  }

  /** The API key for one call, or null when the carrier has none in the Market. */
  apiKey(marketId: MarketId): string | null {
    return this.keysOf(marketId)?.get('api-key') ?? null;
  }

  /**
   * What Mondapac Drive declares for the Market, or null without `realTimeCarrier`
   * settings, key or webhook secret. An explicit `shipping.fleets.mondapac_drive` entry
   * refines the declaration; without one, the legacy
   * `realTimeCarrier` declares every method over its service areas and its temperatures.
   */
  driveCapabilities(marketId: MarketId): FleetCapabilities | null {
    const legacy = this.config(marketId);
    if (legacy === null) return null;
    const currency = this.markets.get(marketId).defaultCurrency;
    const adapter = { idempotentBooking: true, supportsWindow: true } as const;
    const entry = this.fleetEntry(marketId, 'mondapac_drive');
    if (entry !== undefined) {
      const prohibitedClasses = [...new Set([...entry.prohibitedClasses, ...DRIVE_REFUSES])];
      return capabilitiesOf(
        'mondapac_drive',
        { ...entry, enabled: true, prohibitedClasses },
        currency,
        adapter,
      );
    }
    return capabilitiesOf(
      'mondapac_drive',
      {
        enabled: true,
        serviceAreas: [...legacy.serviceAreas],
        outsideCityAreasOnly: false,
        methods: ['instant', 'same_day', 'scheduled'],
        temperatures: [...(legacy.temperatures ?? [legacy.parcel.temperature])],
        maxItemWeightGrams: null,
        maxItems: null,
        maxOrderValueMinor: null,
        prohibitedClasses: [...DRIVE_REFUSES],
      },
      currency,
      adapter,
    );
  }

  /** The `shipping.fleets` entry of a fleet in the Market, or undefined when none is listed. */
  fleetEntry(marketId: MarketId, fleet: FleetCode): FleetEntry | undefined {
    return this.markets.get(marketId).shipping?.fleets?.[fleet];
  }

  realTimeCarrier(market: MarketContext): RealTimeCarrierSettings | null {
    const settings = this.isOn(market.marketId) ? this.config(market.marketId) : null;
    if (settings === null) return null;
    return {
      displayName: settings.displayName,
      serviceAreas: settings.serviceAreas,
      parcel: settings.parcel,
      mode: settings.mode,
      quoteBounds: settings.quoteBounds,
    };
  }

  parcelDefaults(market: MarketContext): ParcelDefaults {
    const { marketId } = market;
    return (this.isOn(marketId) ? this.config(marketId)?.parcel : undefined) ?? DEFAULT_PARCEL;
  }

  fleetDisplayName(market: MarketContext, fleet: FleetCode): string {
    const entry = this.fleetEntry(market.marketId, fleet);
    if (entry?.displayName !== undefined) return entry.displayName;
    if (fleet === 'mondapac_drive') {
      return (
        this.markets.get(market.marketId).shipping?.realTimeCarrier?.displayName ??
        FLEET_NAMES[fleet]
      );
    }
    return FLEET_NAMES[fleet];
  }

  async fleetCoverageOf(market: MarketContext): Promise<FleetAreaCoverage> {
    return await this.areas.fleetCoverageOf(market);
  }

  async serviceAreaOf(market: MarketContext, postcode: string): Promise<string | null> {
    // A read error is thrown, never read as "no area": a fleet limited to trips outside the city
    // areas accepts a null area, so null on error would open it to an in-city trip.
    return (await this.areas.directoryOf(market)).areaFor(market.marketId, postcode)?.code ?? null;
  }
}
