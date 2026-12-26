import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';

/** A service area of the Market, as the free-delivery settings name it. */
export interface FreeDeliveryArea {
  readonly code: string;
  /** Its names by language. */
  readonly names: Readonly<Record<string, string>>;
  readonly region: string | null;
  readonly deliveryEnabled: boolean;
}

export interface FreeDeliveryAreas {
  readonly areas: readonly FreeDeliveryArea[];
  /** The code of the area that holds a full postcode; null for none, or for text that is none. */
  readonly areaOfPostcode: (postcode: string) => string | null;
}

/** What an admin may give a free-delivery amount of its own: a service area or a seller. */
export interface FreeDeliveryTargets {
  /** The Market's areas that are not archived. Throws when they cannot be read. */
  areasOf(market: MarketContext): Promise<readonly FreeDeliveryArea[]>;
  /** The same areas with their postcode lookup, in one read. */
  areaDirectory(market: MarketContext): Promise<FreeDeliveryAreas>;
  /** The approved public store names of the Market's sellers; `unavailable` when they cannot be read. */
  approvedStoreNames(
    context: CallContext,
  ): Promise<ReadonlyMap<Id<'Seller'>, string> | 'unavailable'>;
  /** The names an admin sees for these sellers, approved or not; null: no name is known. */
  storeNames(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, string | null> | 'unavailable'>;
  /** Those of the ids that are no seller of the Market; `unavailable` when that cannot be told. */
  unknownSellers(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<readonly Id<'Seller'>[] | 'unavailable'>;
}

export const FREE_DELIVERY_TARGETS = Symbol('PROMOTIONS_FREE_DELIVERY_TARGETS');
