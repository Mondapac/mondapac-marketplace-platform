import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { FirstOrderSettings } from './promotions-policy';

/** The first-order discount an admin has edited (`promotions.first_order_settings`); none means the config defaults. */
export interface FirstOrderSettingsRepository {
  find(market: MarketContext): Promise<FirstOrderSettings | null>;
  /** Like {@link find}, with the row locked until the unit ends when it exists. */
  findForUpdate(market: MarketContext): Promise<FirstOrderSettings | null>;
  save(
    market: MarketContext,
    settings: FirstOrderSettings,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<void>;
}

export interface ShippingThresholdRecord {
  readonly id: Id<'FreeShippingThreshold'>;
  readonly zoneCode: string;
  readonly thresholdMinor: bigint;
}

/** The free-shipping thresholds per delivery zone (`promotions.free_shipping_thresholds`). */
export interface ShippingThresholdRepository {
  list(market: MarketContext): Promise<readonly ShippingThresholdRecord[]>;
  find(market: MarketContext, zoneCode: string): Promise<ShippingThresholdRecord | null>;
  /** Gives all these zones one threshold (inserting a row with `newId` for a zone that has none). */
  saveMany(
    market: MarketContext,
    zones: readonly { readonly newId: Id<'FreeShippingThreshold'>; readonly zoneCode: string }[],
    thresholdMinor: bigint,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<void>;
  /** Removes the zones' rows: they then use the Market default. */
  removeMany(market: MarketContext, zoneCodes: readonly string[]): Promise<void>;
}

/**
 * How free delivery is earned in a Market: `WHOLE_CART`, the zone's threshold against the whole
 * order's goods (all deliveries free); `PER_SELLER`, each seller's goods against that seller's own
 * threshold (only that seller's delivery free).
 */
export const FREE_SHIPPING_MODES = ['WHOLE_CART', 'PER_SELLER'] as const;
export type FreeShippingMode = (typeof FREE_SHIPPING_MODES)[number];

/** The admin's free-delivery mode of a Market (`promotions.free_shipping_modes`). */
export interface FreeShippingModeRecord {
  readonly mode: FreeShippingMode;
  /** The per-seller threshold of a seller with no number of its own, minor units (at least 1). */
  readonly sellerDefaultMinor: bigint;
  /** Free delivery is on in the Market. */
  readonly enabled: boolean;
  /** The amount of a zone with none of its own; null: never saved, the config amount applies. */
  readonly defaultThresholdMinor: bigint | null;
  /** Raised by every change of the free-delivery settings, the zones' and sellers' included. */
  readonly version: number;
}

export interface SellerShippingThresholdRecord {
  readonly id: Id<'SellerShippingThreshold'>;
  readonly sellerId: Id<'Seller'>;
  readonly thresholdMinor: bigint;
}

/**
 * The free-delivery mode of the Market and the per-seller thresholds
 * (`promotions.free_shipping_modes`, `promotions.seller_free_shipping_thresholds`). No mode row is
 * free delivery off, in the whole-cart mode with the Market default from config.
 */
export interface FreeShippingModeRepository {
  find(market: MarketContext): Promise<FreeShippingModeRecord | null>;
  /** Like {@link find}, with the row locked until the unit ends when it exists. */
  findForUpdate(market: MarketContext): Promise<FreeShippingModeRecord | null>;
  /**
   * Inserts `record` when the Market has no row yet and does nothing otherwise, so the row exists
   * for {@link findForUpdate} to lock: two first changes then queue on it instead of both reading
   * "no row" (Hassan L1).
   */
  ensure(
    market: MarketContext,
    record: FreeShippingModeRecord,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<void>;
  save(
    market: MarketContext,
    record: FreeShippingModeRecord,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<void>;
  /** Every seller with a number of its own, by seller id. */
  listSellers(market: MarketContext): Promise<readonly SellerShippingThresholdRecord[]>;
  /** The numbers of these sellers; a seller without one is absent. */
  sellersOf(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, bigint>>;
  findSeller(
    market: MarketContext,
    sellerId: Id<'Seller'>,
  ): Promise<SellerShippingThresholdRecord | null>;
  /** Gives all these sellers one threshold (inserting a row with `newId` for one that has none). */
  saveSellers(
    market: MarketContext,
    sellers: readonly {
      readonly newId: Id<'SellerShippingThreshold'>;
      readonly sellerId: Id<'Seller'>;
    }[],
    thresholdMinor: bigint,
    at: Temporal.Instant,
    by: Id<'Account'>,
  ): Promise<void>;
  /** Removes the sellers' rows: they then use the per-seller default. */
  removeSellers(market: MarketContext, sellerIds: readonly Id<'Seller'>[]): Promise<void>;
}

export const FREE_SHIPPING_MODE_REPOSITORY = Symbol('PROMOTIONS_FREE_SHIPPING_MODE_REPOSITORY');
export const FIRST_ORDER_SETTINGS_REPOSITORY = Symbol('PROMOTIONS_FIRST_ORDER_SETTINGS_REPOSITORY');
export const SHIPPING_THRESHOLD_REPOSITORY = Symbol('PROMOTIONS_SHIPPING_THRESHOLD_REPOSITORY');
