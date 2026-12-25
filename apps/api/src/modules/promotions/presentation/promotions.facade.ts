import type { CallContext, Id, Money, Temporal } from '@mondapac/shared-kernel';
import type { ViewFreeShippingThreshold } from '../application/use-cases/view-free-shipping-threshold.use-case';
import type { DescribeOffer } from '../application/use-cases/describe-offer.use-case';
import type { DescribeSiteOffers } from '../application/use-cases/describe-site-offers.use-case';
import type { ListAdvertisableOffers } from '../application/use-cases/list-advertisable-offers.use-case';
import type { ListStoreOffers } from '../application/use-cases/list-store-offers.use-case';
import type { ListSaleScopes } from '../application/use-cases/list-sale-scopes.use-case';
import type { ListSalePrices } from '../application/use-cases/list-sale-prices.use-case';
import type { ViewAutomaticDiscount } from '../application/use-cases/view-automatic-discount.use-case';
import type { ListPublicOffers } from '../application/use-cases/list-public-offers.use-case';
import type { CheckWasPrice } from '../application/use-cases/check-was-price.use-case';
import type { QuoteDiscounts } from '../application/use-cases/quote-discounts.use-case';
import type { ListCouponOffers } from '../application/use-cases/list-coupon-offers.use-case';
import type { QuoteOwnDiscounts } from '../application/use-cases/quote-own-discounts.use-case';
import type { RedeemOwnDiscounts } from '../application/use-cases/redeem-own-discounts.use-case';
import type { ListStaleRedemptions } from '../application/use-cases/list-stale-redemptions.use-case';
import type { SettleRedemptions } from '../application/use-cases/settle-redemptions.use-case';
import type {
  RedeemDiscounts,
  RedeemFailure,
} from '../application/use-cases/redeem-discounts.use-case';
import type { Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { PromotionsFailure } from '../application/use-cases/quote-discounts.use-case';
import type {
  AutomaticDiscountLine,
  OfferRef,
  PublicOffer,
  PromotionsFacade,
  PromotionsFacadeFailure,
  QuoteRequest,
  RedeemFacadeFailure,
  WasPriceAsk,
  RedeemRequest,
  RedeemResult,
  CouponOffer,
  RedemptionSettlement,
  SalePrice,
  SaleScope,
  SaleUnit,
  StoreOffer,
} from '../contracts';

/** What other modules see: anything a caller cannot act on is "unavailable", and callers fail closed. */
function outward<T>(
  result: Result<T, AccessDenied | PromotionsFailure>,
): Result<T, PromotionsFacadeFailure> {
  if (result.ok) return result;
  const error = result.error;
  if (error.code === 'validation.failed' || error.code === 'promotions.disabled') {
    return { ok: false, error };
  }
  if (error.code.startsWith('access.') && error.code !== 'access.unavailable') {
    return { ok: false, error: error as AccessDenied };
  }
  return { ok: false, error: { code: 'promotions.unavailable' } };
}

/** The redemption's own refusals pass through; the rest as {@link outward}. */
function outwardRedeem(
  result: Result<RedeemResult, AccessDenied | RedeemFailure>,
): Result<RedeemResult, RedeemFacadeFailure> {
  if (result.ok) return result;
  const error = result.error;
  if (
    error.code === 'promotions.quote-changed' ||
    error.code === 'promotions.redemption-released' ||
    error.code === 'conflict.retry'
  ) {
    return { ok: false, error };
  }
  return outward({ ok: false, error });
}

/** Passes the caller's `CallContext` unchanged to one use case, so the gate runs. */
export class PromotionsFacadeImplementation implements PromotionsFacade {
  constructor(
    private readonly quoteDiscounts: QuoteDiscounts,
    private readonly redeemDiscounts: RedeemDiscounts,
    private readonly wasPrice: CheckWasPrice,
    private readonly quoteOwnDiscounts: QuoteOwnDiscounts,
    private readonly redeemOwnDiscounts: RedeemOwnDiscounts,
    private readonly listStale: ListStaleRedemptions,
    private readonly settle: SettleRedemptions,
    private readonly offer: DescribeOffer,
    private readonly freeShipping: ViewFreeShippingThreshold,
    /** Absent in older test wiring: the answer is then `promotions.unavailable`. */
    private readonly publicOffers?: ListPublicOffers,
    /** Absent in older test wiring, as above. */
    private readonly listStoreOffers?: ListStoreOffers,
    /** Absent in older test wiring, as above. */
    private readonly describeSiteOffers?: DescribeSiteOffers,
    /** Absent in older test wiring, as above. */
    private readonly listAdvertisable?: ListAdvertisableOffers,
    /** Absent in older test wiring, as above. */
    private readonly listSalePrices?: ListSalePrices,
    /** Absent in older test wiring, as above. */
    private readonly viewAutomaticDiscount?: ViewAutomaticDiscount,
    /** Absent in older test wiring, as above. */
    private readonly listCouponOffers?: ListCouponOffers,
    /** Absent in older test wiring, as above. */
    private readonly listSaleScopes?: ListSaleScopes,
  ) {}

  staleRedemptions(
    context: CallContext,
    request: {
      readonly before: Temporal.Instant;
      readonly limit: number;
      readonly after?: Id<'Order'>;
    },
  ) {
    return this.listStale.execute(context, request);
  }

  settleRedemptions(
    context: CallContext,
    request: { readonly orderId: Id<'Order'>; readonly outcome: RedemptionSettlement },
  ) {
    return this.settle.execute(context, request);
  }

  // The one decision of the facade for `quote` and `redeem`: which of the pair. The system actor
  // gets the `system` use case; anyone else the customer's own (checkout under the customer's
  // CallContext). The gate still checks the rule of the one chosen.
  redeem(context: CallContext, request: RedeemRequest) {
    const useCase =
      context.actor.kind === 'system' ? this.redeemDiscounts : this.redeemOwnDiscounts;
    return useCase.execute(context, request).then(outwardRedeem);
  }

  quote(context: CallContext, request: QuoteRequest) {
    const useCase = context.actor.kind === 'system' ? this.quoteDiscounts : this.quoteOwnDiscounts;
    return useCase.execute(context, request).then(outward);
  }

  async couponOffers(
    context: CallContext,
    request: QuoteRequest,
  ): Promise<Result<readonly CouponOffer[], PromotionsFacadeFailure>> {
    if (this.listCouponOffers === undefined)
      return { ok: false, error: { code: 'promotions.unavailable' } };
    return outward(await this.listCouponOffers.execute(context, request));
  }

  wasPricesEligible(context: CallContext, asks: readonly WasPriceAsk[]) {
    return this.wasPrice
      .execute(context, {
        asks: asks.map(({ price, ...unit }) => ({
          ...unit,
          price: { amountMinor: price.amount, currency: price.currency },
        })),
      })
      .then(outward);
  }

  describeOffer(context: CallContext, ref: OfferRef) {
    return this.offer.execute(context, ref).then(outward);
  }

  async advertisableOffers(context: CallContext, ask: { readonly text: string | null }) {
    if (this.listAdvertisable === undefined) {
      return { ok: false, error: { code: 'promotions.unavailable' } } as const;
    }
    return outward(await this.listAdvertisable.execute(context, ask));
  }

  async siteOffers(
    context: CallContext,
    refs: readonly OfferRef[],
    options: { readonly includeTest?: boolean } = {},
  ) {
    if (this.describeSiteOffers === undefined) {
      return { ok: false, error: { code: 'promotions.unavailable' } } as const;
    }
    return outward(await this.describeSiteOffers.execute(context, { refs, ...options }));
  }

  async liveOffers(
    context: CallContext,
    ask: { readonly sellerId: Id<'Seller'> | null },
  ): Promise<Result<readonly PublicOffer[], PromotionsFacadeFailure>> {
    if (this.publicOffers === undefined)
      return { ok: false, error: { code: 'promotions.unavailable' } };
    return outward(await this.publicOffers.execute(context, { sellerId: ask.sellerId }));
  }

  async storeOffers(
    context: CallContext,
  ): Promise<Result<readonly StoreOffer[], PromotionsFacadeFailure>> {
    if (this.listStoreOffers === undefined)
      return { ok: false, error: { code: 'promotions.unavailable' } };
    return outward(await this.listStoreOffers.execute(context, {}));
  }

  async salePrices(
    context: CallContext,
    units: readonly SaleUnit[],
  ): Promise<Result<ReadonlyMap<string, SalePrice>, PromotionsFacadeFailure>> {
    if (this.listSalePrices === undefined)
      return { ok: false, error: { code: 'promotions.unavailable' } };
    return outward(await this.listSalePrices.execute(context, { units }));
  }

  async saleScopes(
    context: CallContext,
  ): Promise<Result<readonly SaleScope[], PromotionsFacadeFailure>> {
    if (this.listSaleScopes === undefined)
      return { ok: false, error: { code: 'promotions.unavailable' } };
    return outward(await this.listSaleScopes.execute(context, {}));
  }

  async automaticDiscount(
    context: CallContext,
    lines: readonly AutomaticDiscountLine[],
  ): Promise<Result<Money | null, PromotionsFacadeFailure>> {
    if (this.viewAutomaticDiscount === undefined)
      return { ok: false, error: { code: 'promotions.unavailable' } };
    return outward(await this.viewAutomaticDiscount.execute(context, { lines }));
  }

  freeShippingTerms(
    context: CallContext,
    ask: { readonly zoneCode: string; readonly sellerIds: readonly Id<'Seller'>[] },
  ) {
    return this.freeShipping.execute(context, ask).then(outward);
  }
}
