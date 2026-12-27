import { intersectSpans } from '@mondapac/shared-kernel';
import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import { sellUnitKey, type CatalogFacade } from '../../catalog';
import { sellUnitKeyOf, type InventoryFacade } from '../../inventory';
import { MAX_PRICE_DAYS_SPANS, type PricingFacade } from '../../pricing';
import type { SellersFacade } from '../../sellers';
import type { PriceDays, PriceDaysAsk, PriceHistory } from '../application/ports/price-history';
import type { SellerActivity } from '../application/ports/seller-activity';

/**
 * {@link SellerActivity} over `sellers`' `activeSinceOf`, called with the caller's context
 * unchanged. A refusal, a fault or a seller never approved is null: the approval rule treats the
 * seller as new (fail closed). The zone is `operatingZones`' answer for the one seller.
 */
export class FacadeSellerActivity implements SellerActivity {
  constructor(private readonly sellers: SellersFacade) {}

  async activeSince(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Temporal.Instant | null> {
    try {
      const answer = await this.sellers.activeSinceOf(context, sellerId);
      return answer.ok ? answer.value : null;
    } catch {
      return null;
    }
  }

  async operatingZone(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<{ readonly zone: string | null } | null> {
    try {
      const answer = await this.sellers.operatingZones(context, [sellerId]);
      return answer.ok ? { zone: answer.value.get(sellerId) ?? null } : null;
    } catch {
      return null;
    }
  }
}

/**
 * {@link PriceHistory} over `pricing`'s `daysAtPrice`, called with the caller's context unchanged.
 * Pricing knows since when a price is set, not when buyers could buy at it, so `catalog` (published,
 * listed, switched on), `inventory` (in stock) and `sellers` (approved, the shop not paused or closed
 * for days) are asked first and only the time all three say yes counts: a price nobody could pay was nobody's earlier price. A unit that was never on sale in the
 * window or is not known, one with too many spans to ask, a unit with no price series, a refusal and
 * a fault are null: the was-price rule answers "not eligible" (fail closed).
 */
export class FacadePriceHistory implements PriceHistory {
  constructor(
    private readonly pricing: Pick<PricingFacade, 'daysAtPrice'>,
    private readonly catalog: Pick<CatalogFacade, 'onSaleSpans'>,
    private readonly inventory: Pick<InventoryFacade, 'inStockSpans'>,
    private readonly sellers: Pick<SellersFacade, 'sellingSpansOf'>,
  ) {}

  async daysSoldAtPrice(
    context: CallContext,
    asks: readonly PriceDaysAsk[],
    windowDays: number,
    from: Temporal.Instant,
  ): Promise<readonly (PriceDays | null)[]> {
    const answers: (PriceDays | null)[] = asks.map(() => null);
    if (asks.length === 0) return answers;
    try {
      const units = [...new Map(asks.map(({ unit }) => [sellUnitKey(unit), unit])).values()];
      const sellerIds = [...new Set(units.map((unit) => unit.sellerId))];
      const [onSale, inStock, selling] = await Promise.all([
        this.catalog.onSaleSpans(context, units, from),
        this.inventory.inStockSpans(context, units, from),
        this.sellers.sellingSpansOf(context, sellerIds, from),
      ]);
      if (!onSale.ok || !inStock.ok || !selling.ok) return answers;
      const sold = asks.flatMap(({ unit, price }, index) => {
        const during = intersectSpans(
          intersectSpans(
            onSale.value.get(sellUnitKey(unit)) ?? [],
            inStock.value.get(sellUnitKeyOf(unit)) ?? [],
          ),
          selling.value.get(unit.sellerId) ?? [],
        );
        const { offerId, variantId } = unit;
        return during.length === 0 || during.length > MAX_PRICE_DAYS_SPANS
          ? []
          : [{ index, ask: { key: { offerId, variantId }, price, during } }];
      });
      if (sold.length === 0) return answers;
      const days = await this.pricing.daysAtPrice(
        context,
        sold.map(({ ask }) => ask),
        windowDays,
      );
      if (!days.ok) return answers;
      sold.forEach(({ index, ask: { during } }, at) => {
        const known = days.value[at] ?? null;
        if (known !== null) answers[index] = { days: known, during };
      });
      return answers;
    } catch {
      return asks.map(() => null);
    }
  }
}
