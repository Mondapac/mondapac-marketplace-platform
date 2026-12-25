import { Logger } from '@nestjs/common';
import { err, money, ok } from '@mondapac/shared-kernel';
import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Money, Result } from '@mondapac/shared-kernel';
import {
  MAX_SALE_UNITS,
  saleUnitKeyOf,
  type AutomaticDiscountLine,
  type SalePrice,
  type SaleScope,
  type SaleUnit,
} from '../contracts/promotions.facade';
import { budgetUsedUp } from '../domain/display-status';
import { calculateDiscounts } from '../domain/calculation/engine';
import type { CalculationPromotion } from '../domain/calculation/types';
import type { PromotionRecord } from '../domain/promotion';
import { closesAt } from '../domain/promotion-hours';
import { UNIT_SALE_TYPES } from '../domain/was-price';
import type { PromotionsFailure } from './failures';
import { readCollections, readGoodsFacts } from './goods-facts';
import { activeSettings } from './market-switch';
import type { UsageRecord } from './ports/promotion.repository';
import type { PromotionsSettings } from './ports/promotions-policy';
import type { PromotionsDependencies } from './promotions-dependencies';
import { isSwitchedOff, promotionsForCart, quote } from './quote-flow';

// The discounted price of a unit before it is in a cart (marketing plan PR 2.5): search, the product
// card and the product page show it. There is no second engine: each unit is priced by the cart's
// own calculation, as a cart of one line with one unit. A price is a promise, so only what every
// buyer gets on one unit, whatever else is in the cart, is shown. Everything else stays what it was:
// a discount the cart works out.

const logger = new Logger('PromotionsSalePrices');

/** The types that change the price of ONE unit; the rest need more units, a sum or a code. */
const SINGLE_UNIT_TYPES: ReadonlySet<PromotionRecord['type']> = new Set(UNIT_SALE_TYPES);

/** An amount that ends the discount part-way through an order: it holds for one unit, not for six. */
const isCapped = (record: PromotionRecord): boolean =>
  record.capMinor !== null || record.maxPerOrderMinor !== null;

/** Whether a promotion may be told as a price: any buyer, any quantity, whatever else is bought. */
export const isPromise = (record: PromotionRecord): boolean =>
  record.maxUsesPerCustomer === null && !isCapped(record);

/**
 * Whether a promotion changes the price of one unit by itself. A sale that is not used with other
 * discounts is left out: two of them in one cart give one. It never makes a price wrong: the cart
 * takes it only when it gives the buyer more.
 */
const isUnitSale = (record: PromotionRecord): boolean =>
  SINGLE_UNIT_TYPES.has(record.type) && record.code === null && record.combinable;

/** Whether a buyer sees this promotion as the price of the product and not as an offer to read. */
export const isToldAsPrice = (record: PromotionRecord): boolean =>
  isUnitSale(record) && isPromise(record);

/** When the sale stops for the first time: its end, or before it the close of its hours. */
export function stopsAt(sale: PromotionRecord, now: Temporal.Instant): Temporal.Instant | null {
  const closes = closesAt(sale.hours, now);
  if (closes === null || sale.endsAt === null) return closes ?? sale.endsAt;
  return Temporal.Instant.compare(closes, sale.endsAt) < 0 ? closes : sale.endsAt;
}

interface LoadedSales {
  readonly records: readonly PromotionRecord[];
  readonly usage: ReadonlyMap<Id<'Promotion'>, UsageRecord>;
  readonly optIns: ReadonlyMap<Id<'Promotion'>, readonly Id<'Seller'>[]>;
}

/** What one unit costs with these promotions, and the one that made the price; null for none. */
function bestOf(
  unit: SaleUnit,
  settings: PromotionsSettings,
  promotions: readonly CalculationPromotion[],
): { readonly discount: bigint; readonly promotionId: string } | null {
  const result = calculateDiscounts({
    currency: settings.currency,
    lines: [
      {
        id: 'unit',
        sellerId: unit.sellerId,
        productId: unit.productId,
        unitPrice: unit.price.amount,
        quantity: 1,
      },
    ],
    shipping: [],
    promotions: [...promotions],
    code: null,
    isFirstOrder: false,
    customer: null,
    // The order's commission is not known before checkout, and the platform pays for a discount only
    // out of it: with none, a campaign the commission could make smaller is never promised.
    orderCommission: 0n,
    rules: { lineDiscountCapBps: settings.lineDiscountCapBps },
  });
  if (!result.ok) return null;
  const line = result.value.lines[0];
  const allocation = line?.allocations[0];
  return line === undefined || allocation === undefined || line.discount <= 0n
    ? null
    : { discount: line.discount, promotionId: allocation.promotionId };
}

/**
 * The sale price of one unit, or null. The best sale that may be told as a price is compared with
 * what a cart really gives, for a buyer who can and one who cannot use the offers with a limit per
 * customer: an offer with a cap can win the line and then give less, so no price is shown then.
 */
function salePriceOf(
  unit: SaleUnit,
  settings: PromotionsSettings,
  records: ReadonlyMap<string, PromotionRecord>,
  promotions: readonly CalculationPromotion[],
  now: Temporal.Instant,
): SalePrice | null {
  const mine = promotions.filter(
    (promotion) => promotion.sellerId === null || promotion.sellerId === unit.sellerId,
  );
  const only = (keep: (record: PromotionRecord) => boolean) =>
    mine.filter((promotion) => keep(records.get(promotion.id)!));
  const best = bestOf(unit, settings, only(isPromise));
  if (best === null) return null;
  const sale = records.get(best.promotionId)!;
  // The last of a budget pays for part of a unit: that is not the price of the product.
  const left = mine.find((promotion) => promotion.id === best.promotionId)!.budgetRemaining;
  if (left !== null && left <= best.discount) return null;
  const carts = [
    bestOf(
      unit,
      settings,
      only((r) => r.maxUsesPerCustomer === null),
    ),
  ];
  if (mine.some((promotion) => records.get(promotion.id)!.maxUsesPerCustomer !== null)) {
    carts.push(bestOf(unit, settings, mine));
  }
  const kept = carts.every(
    (cart) =>
      cart !== null && cart.discount >= best.discount && !isCapped(records.get(cart.promotionId)!),
  );
  const amount = unit.price.amount - best.discount;
  return kept && amount > 0n
    ? {
        price: money(amount, settings.currency),
        endsAt: stopsAt(sale, now),
        packDate: sale.packDate,
      }
    : null;
}

const isUnit = (unit: SaleUnit, currency: string): boolean =>
  unit.price.currency === currency && unit.price.amount > 0n;

export async function salePrices(
  deps: PromotionsDependencies,
  context: CallContext,
  units: readonly SaleUnit[],
): Promise<Result<ReadonlyMap<string, SalePrice>, PromotionsFailure>> {
  if (units.length > MAX_SALE_UNITS) {
    return err({ code: 'validation.failed', fields: [{ path: 'units', code: 'size' }] });
  }
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;
  const asked = units.filter((unit) => isUnit(unit, settings.currency));
  if (asked.length === 0) return ok(new Map());
  const now: Temporal.Instant = deps.clock.now();
  const read = await deps.unitOfWork.run<LoadedSales, PromotionsFailure>(
    context.market,
    async () => {
      const records = (
        await deps.promotions.listLive(context.market, now, {
          sellerIds: [...new Set(asked.map((unit) => unit.sellerId))].sort(),
          productIds: [...new Set(asked.map((unit) => unit.productId))].sort(),
        })
      ).filter(isUnitSale);
      if (records.length === 0) return ok({ records, usage: new Map(), optIns: new Map() });
      const usage = await deps.promotions.usageOf(
        context.market,
        records.map((record) => record.id),
      );
      const optIns = await deps.optIns.liveSellers(
        context.market,
        records.filter((r) => r.type === 'CO_FUNDED_CAMPAIGN').map((r) => r.id),
      );
      return ok({ records, usage, optIns });
    },
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'promotions.unavailable' });
  const { records, usage, optIns } = read.value;
  if (records.length === 0) return ok(new Map());
  // A flash sale whose sold units cannot be read is left out (promotionsForCart), as in the quote.
  const flash = records.filter((record) => record.type === 'FLASH_SALE');
  const sold =
    flash.length === 0
      ? null
      : await deps.flashSales.soldUnits(
          context,
          flash.map((record) => record.id),
        );
  const flashRemaining = new Map<Id<'Promotion'>, number>();
  for (const record of flash) {
    const count = sold?.get(record.id);
    if (count === undefined || record.flashUnitLimit === null) continue;
    flashRemaining.set(record.id, Math.max(0, record.flashUnitLimit - count));
  }
  // A sale of a category, a brand or a collection covers the products that are in it now.
  const goods = await readGoodsFacts(
    deps,
    context,
    asked.map((unit) => unit.productId),
    records,
  );
  const promotions = promotionsForCart({
    records,
    usage,
    optIns,
    settings,
    firstOrder: null,
    thresholds: new Map(),
    zones: [],
    testMode: false,
    flashRemaining,
    goods,
  });
  const byId = new Map<string, PromotionRecord>(records.map((record) => [record.id, record]));
  const out = new Map<string, SalePrice>();
  for (const unit of asked) {
    const sale = salePriceOf(unit, settings, byId, promotions, now);
    if (sale !== null) out.set(saleUnitKeyOf(unit), sale);
  }
  return ok(out);
}

/** Whether the uses or the budget of a promotion are gone. */
export const isUsedUp = (
  record: PromotionRecord,
  used: { readonly usesCount: number; readonly spentMinor: bigint } | undefined,
): boolean =>
  (record.maxTotalUses !== null && (used?.usesCount ?? 0) >= record.maxTotalUses) ||
  budgetUsedUp({
    type: record.type,
    budgetMinor: record.budgetMinor,
    spentMinor: used?.spentMinor ?? 0n,
  });

/** Without the flash sales that are sold out or whose sold units are unknown, as in the quote. */
export async function withoutSoldOut(
  deps: PromotionsDependencies,
  context: CallContext,
  records: readonly PromotionRecord[],
): Promise<readonly PromotionRecord[]> {
  const flash = records.filter((record) => record.type === 'FLASH_SALE').map((r) => r.id);
  if (flash.length === 0) return records;
  const sold = await deps.flashSales.soldUnits(context, flash);
  if (sold === null) {
    logger.warn({
      msg: 'promotions.flash-sold-units-unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
  return records.filter((record) => {
    if (record.type !== 'FLASH_SALE') return true;
    const units = sold?.get(record.id);
    return units !== undefined && units < (record.flashUnitLimit ?? 0);
  });
}

/**
 * Where a sale that may be told as a price can apply now, without the used-up ones. Only a first
 * sieve for a list: {@link salePrices} decides for each unit.
 */
export async function saleScopes(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<Result<readonly SaleScope[], PromotionsFailure>> {
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const { currency, rules } = switched.value;
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run(
    context.market,
    async () => {
      const live = (
        await deps.promotions.listLiveOfTypes(context.market, now, UNIT_SALE_TYPES)
      ).filter(
        (record) =>
          isToldAsPrice(record) &&
          !isSwitchedOff(record, rules) &&
          !record.testMode &&
          record.zones.length === 0 &&
          record.currency === currency,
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
  const { optIns } = read.value;
  const records = await withoutSoldOut(deps, context, read.value.records);
  const collections = await readCollections(deps, context, records);
  return ok(
    records.flatMap((record): SaleScope[] => {
      const sellerIds = sellersOnSale(record, optIns.get(record.id) ?? []);
      if (sellerIds !== null && sellerIds.length === 0) return [];
      const { categoryIds, brandIds, collectionIds } = record;
      const productIds =
        collectionIds.length === 0
          ? record.productIds
          : collectionIds.flatMap((id) => collections.products.get(id) ?? []);
      // A collection nobody told about is not an empty one: the reader must not say "no offers".
      const goodsKnown = collectionIds.length === 0 || collections.known;
      if (goodsKnown && collectionIds.length > 0 && productIds.length === 0) return [];
      return [{ sellerIds, productIds, categoryIds, brandIds, goodsKnown }];
    }),
  );
}

/** The sellers a promotion is an offer of: its owner, the ones that joined it, the ones it names, or any (null). */
export function sellersOnSale(
  record: PromotionRecord,
  optedIn: readonly Id<'Seller'>[],
): readonly Id<'Seller'>[] | null {
  if (record.ownerSellerId !== null) return [record.ownerSellerId];
  if (record.type !== 'CO_FUNDED_CAMPAIGN') {
    return record.sellerIds.length === 0 ? null : record.sellerIds;
  }
  return record.sellerIds.length === 0
    ? optedIn
    : optedIn.filter((sellerId) => record.sellerIds.includes(sellerId));
}

/**
 * What a cart gets without a code and without knowing the customer: the quote of a cart with no
 * account. Per-customer offers, audiences, the first order, delivery and the platform's money (it
 * needs the order's commission) are left out, so checkout never gives less for the same goods.
 */
export async function automaticDiscount(
  deps: PromotionsDependencies,
  context: CallContext,
  lines: readonly AutomaticDiscountLine[],
): Promise<Result<Money | null, PromotionsFailure>> {
  const currency = lines[0]?.unitPrice.currency;
  if (currency === undefined) return ok(null);
  const answer = await quote(
    deps,
    context,
    {
      lines,
      shipping: [],
      code: null,
      isFirstOrder: false,
      customerAccountId: null,
      testMode: false,
      orderCommission: money(0n, currency),
    },
    false,
  );
  if (!answer.ok) return answer;
  const { goodsDiscount } = answer.value.totals;
  return ok(goodsDiscount > 0n ? money(goodsDiscount, currency) : null);
}
