import { err, money, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { StoreOffer, StoreOfferTerms } from '../contracts/promotions.facade';
import { namesGoodsGroup } from '../domain/goods-target';
import { type PromotionRecord, taxAllowsPromotion } from '../domain/promotion';
import type { PromotionsFailure } from './failures';
import { activeSettings } from './market-switch';
import type { PromotionsSettings } from './ports/promotions-policy';
import type { PromotionsDependencies } from './promotions-dependencies';
import { isSwitchedOff, sellerShareCapBps } from './quote-flow';
import {
  isToldAsPrice,
  isUsedUp,
  sellersOnSale,
  stopsAt,
  withoutSoldOut,
} from './sale-prices-flow';

// Which stores have an offer of their own now (storefront sellers page, phase 3). Only what a buyer
// gets without doing anything: no code, no customer group or follower audience, no wallet credit, no
// delivery-zone limit, live and not used up, and platform money only where the quote would give it.
// A platform discount for every store says nothing about one store, so only one aimed at chosen
// sellers (or a campaign the seller opted in to) counts. What a page may say of an offer is in
// `terms` (marketing plan PR 2.6): only a seller's own discount paid by the seller, in the words of
// its rule; for the rest the caller says "has offers", never which. An offer on a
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
          (record.funding === 'SELLER' || taxAllowsPromotion(settings.rules, record)) &&
          (record.ownerSellerId !== null ||
            record.sellerIds.length > 0 ||
            record.type === 'CO_FUNDED_CAMPAIGN'),
      );
      const usage = await deps.promotions.usageOf(
        context.market,
        live.map((record) => record.id),
      );
      const records = live.filter((record) => !isUsedUp(record, usage.get(record.id)));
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
  const offers = (await withoutSoldOut(deps, context, records)).flatMap((record): StoreOffer[] =>
    (sellersOnSale(record, optIns.get(record.id) ?? []) ?? []).map((sellerId) => ({
      sellerId,
      productIds: record.productIds,
      needsEveryProduct: record.type === 'BUNDLE',
      terms: termsOf(record, settings, now),
    })),
  );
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
 * seller's own money, or the buyer already sees it as the price of the product. A near-expiry sale
 * is never told in words: they have no place for the date on the pack.
 */
function termsOf(
  record: PromotionRecord,
  settings: PromotionsSettings,
  now: Temporal.Instant,
): StoreOfferTerms | null {
  const kind = KINDS[record.type];
  if (
    kind === undefined ||
    record.ownerSellerId === null ||
    record.funding !== 'SELLER' ||
    record.packDate !== null ||
    isToldAsPrice(record)
  ) {
    return null;
  }
  const amount = (minor: bigint) => money(minor, record.currency);
  const caps = [record.capMinor, record.maxPerOrderMinor].filter((cap) => cap !== null);
  const { reward } = record;
  // The cart holds a discount to the seller's share of each line. "Buy 2, get 1 free" keeps within it
  // over three of the same item, but a cheaper item on a line of its own is then not free.
  const shareCap = Math.min(sellerShareCapBps(record, settings), settings.lineDiscountCapBps);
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
    setItems: record.bundleItems.map(({ productId, quantity }) => ({ productId, quantity })),
    maxShareBps: reward.kind === 'FIXED' || reward.bps > shareCap ? shareCap : null,
    limitedUnits: record.type === 'FLASH_SALE',
    usesPerCustomer: record.maxUsesPerCustomer,
    timesPerOrder: record.maxRepeatsPerOrder,
    combinable: record.combinable,
    endsAt: stopsAt(record, now),
  };
}
