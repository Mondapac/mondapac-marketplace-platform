import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import type { ServiceAreaReader } from '../../../platform/market-config/service-area-reader';
import { readAdminStoreNames, type SellersFacade } from '../../sellers';
import type {
  FreeDeliveryArea,
  FreeDeliveryAreas,
  FreeDeliveryTargets,
} from '../application/ports/free-delivery-targets';

/** sellers' batch limit. */
const BATCH = 100;

/** {@link FreeDeliveryTargets} on the Market's service areas and the sellers facade. */
export class FacadeFreeDeliveryTargets implements FreeDeliveryTargets {
  constructor(
    private readonly areas: Pick<ServiceAreaReader, 'directoryOf'>,
    private readonly sellers: Pick<
      SellersFacade,
      'sellerSummaries' | 'adminSellerNames' | 'approvedStoreNames'
    >,
  ) {}

  async areasOf(market: MarketContext): Promise<readonly FreeDeliveryArea[]> {
    return (await this.areaDirectory(market)).areas;
  }

  async areaDirectory(market: MarketContext): Promise<FreeDeliveryAreas> {
    const directory = await this.areas.directoryOf(market);
    return {
      areas: directory.areasOf(market.marketId).map((area) => ({
        code: area.code,
        names: area.names,
        region: area.region ?? null,
        deliveryEnabled: area.deliveryEnabled,
      })),
      areaOfPostcode: (postcode) => directory.areaFor(market.marketId, postcode)?.code ?? null,
    };
  }

  async approvedStoreNames(context: CallContext) {
    const answer = await this.sellers.approvedStoreNames(context);
    return answer.ok ? answer.value : ('unavailable' as const);
  }

  storeNames(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    return readAdminStoreNames(this.sellers, context, sellerIds);
  }

  async unknownSellers(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    const known = new Set<Id<'Seller'>>();
    for (let at = 0; at < sellerIds.length; at += BATCH) {
      const answer = await this.sellers.sellerSummaries(context, sellerIds.slice(at, at + BATCH));
      if (!answer.ok) return 'unavailable' as const;
      for (const row of answer.value) if (row.exists) known.add(row.sellerId);
    }
    return sellerIds.filter((sellerId) => !known.has(sellerId));
  }
}
