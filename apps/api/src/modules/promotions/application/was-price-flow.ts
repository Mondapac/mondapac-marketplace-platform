import { intersectSpans, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Money } from '@mondapac/shared-kernel';
import { daysOnSaleAtMost, wasPriceEligible, type SaleRun } from '../domain/was-price';
import type { PricedUnit } from './ports/price-history';
import type { PromotionsSettings } from './ports/promotions-policy';
import type { PromotionsDependencies } from './promotions-dependencies';

/** The most sales of one seller read for one answer; with more, the history is "not known". */
export const MAX_SALE_RUNS = 500;

/** One was-price question. */
export interface WasPriceQuestion {
  readonly unit: PricedUnit & {
    readonly sellerId: Id<'Seller'>;
    /** Null when it is not known: then every sale of the seller counts. */
    readonly productId: Id<'Product'> | null;
  };
  readonly price: Money;
}

/**
 * For each question, in their order, whether the unit really sold at the price on enough days (the
 * was-price rule). `pricing` knows its own prices only, so the days a sale of this module may have
 * run on the product are taken off: a price nobody paid is not an earlier price. What cannot be
 * read is not a yes. A whole list costs one read of `pricing` and one short unit here, with one
 * query for each seller whose unit passed the first test.
 */
export async function soldLongEnoughAt(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  questions: readonly WasPriceQuestion[],
): Promise<readonly boolean[]> {
  const to = deps.clock.now();
  const no = questions.map(() => false);
  if (questions.length === 0) return no;
  const rule = settings.wasPrice;
  try {
    const days = await deps.priceHistory.daysSoldAtPrice(
      context,
      questions.map(({ unit: { offerId, variantId }, price }) => ({
        unit: { offerId, variantId },
        price,
      })),
      rule.windowDays,
      to.subtract({ hours: rule.windowDays * 24 }),
    );
    const open = (index: number) => wasPriceEligible(days[index]?.days ?? null, rule);
    const sellerIds = [
      ...new Set(questions.filter((_, index) => open(index)).map(({ unit }) => unit.sellerId)),
    ].sort();
    if (sellerIds.length === 0) return no;
    const from = to.subtract({ hours: rule.windowDays * 24 });
    const sales = await deps.unitOfWork.run<ReadonlyMap<Id<'Seller'>, readonly SaleRun[]>, never>(
      context.market,
      async () => {
        const runs = new Map<Id<'Seller'>, readonly SaleRun[]>();
        for (const sellerId of sellerIds) {
          const scope = { sellerId, from, to };
          runs.set(
            sellerId,
            await deps.promotions.listSaleRuns(context.market, scope, MAX_SALE_RUNS + 1),
          );
        }
        return ok(runs);
      },
      { readOnly: true },
    );
    if (!sales.ok) return no;
    return questions.map(({ unit }, index) => {
      const runs = sales.value.get(unit.sellerId);
      if (!open(index) || runs === undefined || runs.length > MAX_SALE_RUNS) return false;
      // A sale while nobody could buy the unit took no day that was counted.
      const { days: atPrice, during } = days[index]!;
      const counted = intersectSpans(during, [{ from, to }]);
      return wasPriceEligible(atPrice - daysOnSaleAtMost(runs, unit, counted, to), rule);
    });
  } catch {
    return no;
  }
}
