import type { MarketContext, MarketId } from '@mondapac/shared-kernel';
import type { MarketConfig } from '../../../platform/market-config/market-config';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { CourierKeysOf } from './courier-keys';
import type { FleetCapabilities } from '../domain/fleet';

export type AusPostConfig = NonNullable<NonNullable<MarketConfig['shipping']>['auspost']>;

/** What one Market's Australia Post is, ready for a call: settings, credentials and currency. */
export interface AusPostMarketSettings {
  readonly config: AusPostConfig;
  /** The Market's default currency: Australia Post prices carry none in the answers we read. */
  readonly currency: string;
  readonly apiKey: string;
  readonly apiPassword: string;
  readonly accountNumber: string;
}

/**
 * Australia Post's settings of a Market from `shipping.auspost`, on only when the section says
 * `enabled` and its keys are set, in the panel or on the server (fail closed: absent means off).
 * Asked on every call; nothing of a key is kept.
 */
export class ConfigAusPostPolicy {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly keysOf: CourierKeysOf,
  ) {}

  /** The settings for a call, or null when Australia Post is off for the Market. */
  settings(marketId: MarketId): AusPostMarketSettings | null {
    const market = this.markets.get(marketId);
    const config = market.shipping?.auspost;
    if (config === undefined || !config.enabled) return null;
    const keys = this.keysOf(marketId);
    if (keys === null) return null;
    return {
      config,
      currency: market.defaultCurrency,
      apiKey: keys.get('api-key'),
      apiPassword: keys.get('api-password'),
      accountNumber: keys.get('account-number'),
    };
  }

  /**
   * What Australia Post declares for the Market, or null when it is off. Scheduled only (a
   * multi-day postal service: never instant or same day), ambient parcels only, and no buyer
   * window (`supportsWindow` false: a scheduled order that carries a window goes to another
   * fleet). `outsideCityAreasOnly` and `serviceAreas` come from the Market's config; the order
   * value cap is in the Market's default currency, never a constant of the core.
   */
  capabilities(market: MarketContext): FleetCapabilities | null {
    const settings = this.settings(market.marketId);
    if (settings === null) return null;
    const { config } = settings;
    return {
      fleet: 'auspost',
      methods: config.modes.includes('scheduled') ? ['scheduled'] : [],
      serviceAreas: [...config.serviceAreas],
      outsideCityAreasOnly: config.outsideCityAreasOnly,
      temperatures: ['ambient'],
      maxItemWeightGrams: config.limits.maxItemWeightGrams,
      maxItems: config.limits.maxItems,
      maxOrderValue: {
        amount: BigInt(config.limits.maxOrderValueMinor),
        currency: settings.currency,
      },
      prohibitedClasses: [...config.prohibitedClasses],
      // No idempotency key is documented, so a shipment is created once and never repeated.
      idempotentBooking: false,
      supportsWindow: false,
    };
  }
}
