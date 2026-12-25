import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { StoreOffer } from '../contracts/promotions.facade';
import { budgetUsedUp } from '../domain/display-status';
import { namesGoodsGroup } from '../domain/goods-target';
import type { PromotionRecord } from '../domain/promotion';
import type { PromotionsFailure } from './failures';
import { activeSettings } from './market-switch';
import type { PromotionsDependencies } from './promotions-dependencies';
import { isSwitchedOff } from './quote-flow';

// Which stores have an offer of their own now (storefront sellers page, phase 3). Only what a buyer
// gets without doing anything: no code, no customer group or follower audience, no wallet credit, no
// delivery-zone limit, live and not used up, and platform money only where the quote would give it.
// A platform discount for every store says nothing about one store, so only one aimed at chosen
// sellers (or a campaign the seller opted in to) counts. The caller says "has offers", never which:
// a seller's own promotion is not advertised by the platform (see offer-flow). An offer on a
// category, a brand or a collection is left out: whether the store sells such goods is not asked
// here, and a store must never be shown with an offer it does not have. A gift with purchase is left
// out for the same reason: the buyer has to add the gift, and whether it is in stock is not asked.

const STORE_OFFER_TYPES: readonly PromotionRecord['type'][] = [
  'SELLER_SALE',
  'CART_DISCOUNT',
  'CO_FUNDED_CAMPAIGN',
  'TIERED_CART',
  'BUY_X_GET_Y',
  'MULTI_BUY',
  'BUNDLE',
  'FLASH_SALE',
];

export async function listStoreOffers(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<Result<readonly StoreOffer[], PromotionsFailure>> {
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run(
    context.market,
    async () => {
      const live = (
        await deps.promotions.listLiveOfTypes(context.market, now, STORE_OFFER_TYPES)
      ).filter(
        (record) =>
          record.code === null &&
          !record.testMode &&
          !isSwitchedOff(record, settings.rules) &&
          record.currency === settings.currency &&
          record.zones.length === 0 &&
          !namesGoodsGroup(record) &&
          (record.funding === 'SELLER' || settings.rules.gstRulingConfirmed) &&
          (record.ownerSellerId !== null ||
            record.sellerIds.length > 0 ||
            record.type === 'CO_FUNDED_CAMPAIGN'),
      );
      const usage = await deps.promotions.usageOf(
        context.market,
        live.map((record) => record.id),
      );
      const records = live.filter((record) => {
        const used = usage.get(record.id);
        return (
          (record.maxTotalUses === null || (used?.usesCount ?? 0) < record.maxTotalUses) &&
          !budgetUsedUp({
            type: record.type,
            budgetMinor: record.budgetMinor,
            spentMinor: used?.spentMinor ?? 0n,
          })
        );
      });
      const optIns = await deps.optIns.liveSellers(
        context.market,
        records.filter((r) => r.type === 'CO_FUNDED_CAMPAIGN').map((r) => r.id),
      );
      return ok({ records, optIns });
    },
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'promotions.unavailable' });
  const { records, optIns } = read.value;
  const flash = records.filter((record) => record.type === 'FLASH_SALE').map((r) => r.id);
  const sold = flash.length === 0 ? null : await deps.flashSales.soldUnits(context, flash);
  const offers = records.flatMap((record): StoreOffer[] => {
    if (record.type === 'FLASH_SALE') {
      // Unknown or sold out: not promised (the quote leaves such a sale out too).
      const units = sold?.get(record.id);
      if (units === undefined || units >= (record.flashUnitLimit ?? 0)) return [];
    }
    return sellersOf(record, optIns.get(record.id) ?? []).map((sellerId) => ({
      sellerId,
      productIds: record.productIds,
      needsEveryProduct: record.type === 'BUNDLE',
    }));
  });
  return ok(offers);
}

/** The stores a promotion is an offer of. */
function sellersOf(
  record: PromotionRecord,
  optedIn: readonly Id<'Seller'>[],
): readonly Id<'Seller'>[] {
  if (record.ownerSellerId !== null) return [record.ownerSellerId];
  if (record.type !== 'CO_FUNDED_CAMPAIGN') return record.sellerIds;
  return record.sellerIds.length === 0
    ? optedIn
    : optedIn.filter((sellerId) => record.sellerIds.includes(sellerId));
}
