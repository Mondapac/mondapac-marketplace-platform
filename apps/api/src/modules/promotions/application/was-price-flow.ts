import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Money } from '@mondapac/shared-kernel';
import { daysOnSaleAtMost, wasPriceEligible, type SaleRun } from '../domain/was-price';
import type { PricedUnit } from './ports/price-history';
import type { PromotionsSettings } from './ports/promotions-policy';
import type { PromotionsDependencies } from './promotions-dependencies';

/** The most sales of one seller read for one answer; with more, the history is "not known". */
export const MAX_SALE_RUNS = 500;

/**
 * Whether the unit really sold at `price` on enough days (the was-price rule). `pricing` knows its
 * own prices only, so the days a sale of this module may have run on the product are taken off:
 * a price nobody paid is not an earlier price. What cannot be read is not a yes.
 */
export async function soldLongEnoughAt(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  unit: PricedUnit & {
    readonly sellerId: Id<'Seller'>;
    /** Null when it is not known: then every sale of the seller counts. */
    readonly productId: Id<'Product'> | null;
  },
  price: Money,
): Promise<boolean> {
  const rule = settings.wasPrice;
  try {
    const { offerId, variantId, sellerId } = unit;
    const days = await deps.priceHistory.daysSoldAtPrice(
      context,
      { offerId, variantId },
      price,
      rule.windowDays,
    );
    if (days === null || !wasPriceEligible(days, rule)) return false;
    const to = deps.clock.now();
    const from = to.subtract({ hours: rule.windowDays * 24 });
    const sales = await deps.unitOfWork.run<readonly SaleRun[], never>(
      context.market,
      async () =>
        ok(
          await deps.promotions.listSaleRuns(
            context.market,
            { sellerId, from, to },
            MAX_SALE_RUNS + 1,
          ),
        ),
      { readOnly: true },
    );
    if (!sales.ok || sales.value.length > MAX_SALE_RUNS) return false;
    return wasPriceEligible(days - daysOnSaleAtMost(sales.value, unit, from, to), rule);
  } catch {
    return false;
  }
}
