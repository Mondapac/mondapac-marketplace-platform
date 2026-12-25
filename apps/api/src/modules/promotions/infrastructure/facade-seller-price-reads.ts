import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { PricingFacade } from '../../pricing';
import type { SellersFacade } from '../../sellers';
import type { PriceDaysAsk, PriceHistory } from '../application/ports/price-history';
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
 * A refusal or a fault is null for every ask, and a unit with no price series is null: the
 * was-price rule answers "not eligible" (fail closed).
 */
export class FacadePriceHistory implements PriceHistory {
  constructor(private readonly pricing: PricingFacade) {}

  async daysSoldAtPrice(
    context: CallContext,
    asks: readonly PriceDaysAsk[],
    windowDays: number,
  ): Promise<readonly (number | null)[]> {
    const unknown = asks.map(() => null);
    try {
      const answer = await this.pricing.daysAtPrice(
        context,
        asks.map(({ unit: { offerId, variantId }, price }) => ({
          key: { offerId, variantId },
          price,
        })),
        windowDays,
      );
      return answer.ok ? answer.value : unknown;
    } catch {
      return unknown;
    }
  }
}
