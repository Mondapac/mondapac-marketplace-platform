import type { MarketContext, MarketId } from '@mondapac/shared-kernel';
import type { MarketConfig } from '../../../platform/market-config/market-config';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { CourierKeysOf } from './courier-keys';
import type { CarrierMethod } from '../domain/booking-service';
import type { FleetCapabilities } from '../domain/fleet';

export type UberDirectConfig = NonNullable<NonNullable<MarketConfig['shipping']>['uberDirect']>;

/** What one Market's Uber Direct is, ready for a call: settings, credentials and the country. */
export interface UberDirectMarketSettings {
  readonly config: UberDirectConfig;
  readonly country: string;
  /** The Market's default currency: the one the limits and the order value are in. */
  readonly currency: string;
  readonly customerId: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly revision: string;
}

/**
 * Uber Direct's settings of a Market from `shipping.uberDirect`, on only when the section says
 * `enabled`, the Market has an address country and its keys are set, in the panel or on
 * the server (fail closed: absent means off). Asked on every call; nothing of a key is kept.
 */
export class ConfigUberDirectPolicy {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly keysOf: CourierKeysOf,
  ) {}

  /** The settings for a call, or null when Uber Direct is off for the Market. */
  settings(marketId: MarketId): UberDirectMarketSettings | null {
    const market = this.markets.get(marketId);
    const config = market.shipping?.uberDirect;
    const country = market.customers?.address.countryCode;
    if (config === undefined || !config.enabled || country === undefined) return null;
    const keys = this.keysOf(marketId);
    if (keys === null) return null;
    return {
      config,
      country,
      currency: market.defaultCurrency,
      customerId: keys.get('customer-id'),
      clientId: keys.get('client-id'),
      clientSecret: keys.get('client-secret'),
      revision: keys.revision,
    };
  }

  /**
   * What Uber Direct declares for the Market, or null when it is off. The methods follow the
   * configured modes (on demand: instant and same day; scheduled: the buyer's window). The order
   * value cap is in the Market's default currency, never a constant of the core.
   */
  capabilities(market: MarketContext): FleetCapabilities | null {
    const settings = this.settings(market.marketId);
    if (settings === null) return null;
    const { config } = settings;
    const methods: CarrierMethod[] = [
      ...(config.modes.includes('on_demand') ? (['instant', 'same_day'] as const) : []),
      ...(config.modes.includes('scheduled') ? (['scheduled'] as const) : []),
    ];
    return {
      fleet: 'uber_direct',
      methods,
      serviceAreas: [...config.serviceAreas],
      outsideCityAreasOnly: false,
      temperatures: [...config.temperatures],
      maxItemWeightGrams: config.limits.maxItemWeightGrams,
      maxItems: config.limits.maxItems,
      maxOrderValue: {
        amount: BigInt(config.limits.maxOrderValueMinor),
        currency: this.markets.get(market.marketId).defaultCurrency,
      },
      prohibitedClasses: [...config.prohibitedClasses],
      // Uber's dedupe of `POST deliveries` by `external_id` is not verified, so booking is a
      // single attempt and a lost answer is "carrier-unknown". Switch to true only after Uber's
      // documented dedupe field is confirmed on the test account (and the client may retry then).
      idempotentBooking: false,
      supportsWindow: true,
    };
  }
}
