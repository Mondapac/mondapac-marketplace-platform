import { err, money, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { StoreOffer, StoreOfferTerms } from '../contracts/promotions.facade';
import { budgetUsedUp } from '../domain/display-status';
import { namesGoodsGroup } from '../domain/goods-target';
import type { PromotionRecord } from '../domain/promotion';
import type { PromotionsFailure } from './failures';
import { activeSettings } from './market-switch';
import type { PromotionsDependencies } from './promotions-dependencies';
import { isToldAsPrice, sellersOnSale } from './sale-prices-flow';

// Which stores have an offer of their own now (storefront sellers page, phase 3). Only what a buyer
// gets without doing anything: no code, no customer group or follower audience, no wallet credit, no
// delivery-zone limit, live and not used up, and platform money only where the quote would give it.
// A platform discount for every store says nothing about one store, so only one aimed at chosen
// sellers (or a campaign the seller opted in to) counts. What a page may say of an offer is in
// `terms` (marketing plan PR 2.6): only a seller's own discount paid by the seller, in the words of
// its rule; for the rest the caller says "has offers", never which. An offer on a
// category, a brand or a collection is left out: whether the store sells such goods is not asked
// here, and a store must never be shown with an offer it does not have.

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
    return (sellersOnSale(record, optIns.get(record.id) ?? []) ?? []).map((sellerId) => ({
      sellerId,
      productIds: record.productIds,
      needsEveryProduct: record.type === 'BUNDLE',
      terms: termsOf(record),
    }));
  });
  return ok(offers);
}

const KINDS: Partial<Record<PromotionRecord['type'], StoreOfferTerms['kind']>> = {
  SELLER_SALE: 'sale',
  FLASH_SALE: 'sale',
  CART_DISCOUNT: 'cart',
  BUY_X_GET_Y: 'buy-get',
  MULTI_BUY: 'multi-buy',
  BUNDLE: 'bundle',
};

/**
 * The words of a seller's own discount, or null when the site may not tell it: it is not the
 * seller's own money, or the buyer already sees it as the price of the product.
 */
function termsOf(record: PromotionRecord): StoreOfferTerms | null {
  const kind = KINDS[record.type];
  if (
    kind === undefined ||
    record.ownerSellerId === null ||
    record.funding !== 'SELLER' ||
    isToldAsPrice(record)
  ) {
    return null;
  }
  const amount = (minor: bigint) => money(minor, record.currency);
  const caps = [record.capMinor, record.maxPerOrderMinor].filter((cap) => cap !== null);
  const { reward } = record;
  return {
    kind,
    reward:
      reward.kind === 'PERCENT'
        ? { kind: 'percent', bps: reward.bps }
        : { kind: 'fixed', amount: amount(reward.amount) },
    cap: caps.length === 0 ? null : amount(caps.reduce((low, cap) => (cap < low ? cap : low))),
    minSpend: record.minSpendMinor === null ? null : amount(record.minSpendMinor),
    buyQty: record.buyQty,
    getQty: record.getQty,
    groupQty: record.groupQty,
    setQty:
      kind === 'bundle' ? record.bundleItems.reduce((sum, item) => sum + item.quantity, 0) : null,
    usesPerCustomer: record.maxUsesPerCustomer,
    timesPerOrder: record.maxRepeatsPerOrder,
    combinable: record.combinable,
    endsAt: record.endsAt,
  };
}
