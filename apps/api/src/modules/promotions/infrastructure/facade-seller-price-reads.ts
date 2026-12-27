import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { CatalogFacade } from '../../catalog';
import type { PricingFacade } from '../../pricing';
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
 * Pricing knows since when a price is set, not since when buyers could see it, so `catalog` is asked
 * first and no day before that counts: a price tried on a draft was nobody's earlier price. A unit
 * that is not published or not known, a unit with no price series, a refusal and a fault are null:
 * the was-price rule answers "not eligible" (fail closed).
 */
export class FacadePriceHistory implements PriceHistory {
  constructor(
    private readonly pricing: Pick<PricingFacade, 'daysAtPrice'>,
    private readonly catalog: Pick<CatalogFacade, 'offerSellUnits'>,
  ) {}

  async daysSoldAtPrice(
    context: CallContext,
    asks: readonly PriceDaysAsk[],
    windowDays: number,
  ): Promise<readonly (PriceDays | null)[]> {
    const answers: (PriceDays | null)[] = asks.map(() => null);
    if (asks.length === 0) return answers;
    try {
      const offers = await this.catalog.offerSellUnits(context, [
        ...new Set(asks.map(({ unit }) => unit.offerId)),
      ]);
      if (!offers.ok) return answers;
      const seen = asks.flatMap(({ unit: { offerId, variantId }, price }, index) => {
        const unit = offers.value.get(offerId)?.sellUnits.find((u) => u.variantId === variantId);
        const since = unit?.publishedSince ?? null;
        return since === null
          ? []
          : [{ index, ask: { key: { offerId, variantId }, price, since } }];
      });
      if (seen.length === 0) return answers;
      const days = await this.pricing.daysAtPrice(
        context,
        seen.map(({ ask }) => ask),
        windowDays,
      );
      if (!days.ok) return answers;
      seen.forEach(({ index, ask: { since } }, at) => {
        const known = days.value[at] ?? null;
        if (known !== null) answers[index] = { days: known, since };
      });
      return answers;
    } catch {
      return asks.map(() => null);
    }
  }
}
