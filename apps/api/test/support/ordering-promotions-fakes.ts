import { encodePayload, err, ok, type Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Money, PendingEvent, Result } from '@mondapac/shared-kernel';
import type { OutboxWriter } from '../../src/platform/events/outbox-writer';
import { ORDERING_EVENTS } from '../../src/modules/ordering/domain/events';
import type {
  FreeDeliveryReason,
  FreeDeliveryTerms,
  BuyerDiscount,
  CartQuote,
  CodeRefusal,
  CouponOffer,
  LinePackDate,
  PromotionsFacade,
  PromotionsFacadeFailure,
  QuoteLine,
  QuoteRequest,
  QuoteShipping,
  RedeemFacadeFailure,
  RedeemRequest,
  RedeemResult,
  RedemptionSettlement,
  RedemptionSweepFailure,
} from '../../src/modules/promotions';
import type {
  GoodsLine,
  OrderGoods,
} from '../../src/modules/ordering/application/ports/order-goods';
import type { DeliveryGoods } from '../../src/modules/shipping';
import type { OrderProducts } from '../../src/modules/ordering/application/ports/order-products';

/** The product of each Offer as checkout reads it from catalog: `product-<offer>` unless set. */
/** What the catalog says of the goods, per Offer; nothing stated unless a test says so. */
export class FakeOrderGoods implements OrderGoods {
  readonly byOffer = new Map<Id<'Offer'>, Partial<Omit<DeliveryGoods, 'quantity'>>>();
  fail = false;

  goodsOf(_context: CallContext, lines: readonly GoodsLine[]): Promise<readonly DeliveryGoods[]> {
    if (this.fail) return Promise.reject(new Error('goods'));
    return Promise.resolve(
      lines.map(({ offerId, quantity }) => ({
        weightGrams: null,
        sizeMm: null,
        temperature: null,
        dangerousGoods: null,
        ...this.byOffer.get(offerId),
        quantity,
      })),
    );
  }
}

export class FakeOrderProducts implements OrderProducts {
  readonly byOffer = new Map<Id<'Offer'>, Id<'Product'>>();
  readonly unknown = new Set<Id<'Offer'>>();
  fail = false;

  productsOf(
    _context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<ReadonlyMap<Id<'Offer'>, Id<'Product'>>> {
    if (this.fail) return Promise.reject(new Error('products'));
    return Promise.resolve(
      new Map(
        offerIds
          .filter((id) => !this.unknown.has(id))
          .map((id) => [id, this.byOffer.get(id) ?? (id as unknown as Id<'Product'>)] as const),
      ),
    );
  }
}

/** One discount the fake gives a line: the seller's and the platform's shares of it. */
export interface FakeLineDiscount {
  readonly sellerShare: bigint;
  readonly platformShare: bigint;
}

/**
 * A {@link PromotionsFacade} for ordering's tests. With nothing set it gives no discount (the
 * Market switch off). `lineDiscount` and `shippingDiscount` give discounts; the platform's share of
 * the goods discounts is capped by the request's commission, as promotions caps it. `codes` are the
 * codes that apply. Every request is kept; `redeemAnswers` answers the redemptions in turn.
 */
export class FakePromotions implements PromotionsFacade {
  readonly quotes: { context: CallContext; request: QuoteRequest }[] = [];
  readonly redeems: { context: CallContext; request: RedeemRequest }[] = [];
  lineDiscount: (line: QuoteLine) => FakeLineDiscount | null = () => null;
  /** The units a near-expiry sale sells of a line, with the date on their pack. */
  packDate: (line: QuoteLine) => Omit<LinePackDate, 'lineId'> | null = () => null;
  shippingDiscount: (charge: QuoteShipping) => bigint = () => 0n;
  /** Why the fake discounts a delivery (only asked when it does). */
  shippingReason: (charge: QuoteShipping) => FreeDeliveryReason = () => 'threshold';
  readonly codes = new Set<string>();
  /** Why a code that does not apply is refused; one that is missing is `not-usable`. */
  readonly refusals = new Map<string, CodeRefusal>();
  /** The Market switch, as the quote answers it. */
  enabled = true;
  quoteFailure: PromotionsFacadeFailure | null = null;
  readonly redeemAnswers: Result<RedeemResult, RedeemFacadeFailure>[] = [];

  quote(
    context: CallContext,
    request: QuoteRequest,
  ): Promise<Result<CartQuote, PromotionsFacadeFailure>> {
    this.quotes.push({ context, request });
    if (this.quoteFailure !== null) return Promise.resolve(err(this.quoteFailure));
    return Promise.resolve(ok(this.calculate(request)));
  }

  /** The coupons the fake's customer has; `null`: they cannot be read. */
  coupons: readonly CouponOffer[] | null = [];
  readonly couponAsks: QuoteRequest[] = [];

  couponOffers(
    _context: CallContext,
    request: QuoteRequest,
  ): Promise<Result<readonly CouponOffer[], PromotionsFacadeFailure>> {
    this.couponAsks.push(request);
    return Promise.resolve(
      this.coupons === null ? err({ code: 'promotions.unavailable' as const }) : ok(this.coupons),
    );
  }

  redeem(
    context: CallContext,
    request: RedeemRequest,
  ): Promise<Result<RedeemResult, RedeemFacadeFailure>> {
    this.redeems.push({ context, request });
    return Promise.resolve(this.redeemAnswers.shift() ?? ok({ outcome: 'redeemed' as const }));
  }

  /** The orders the sweep is told hold stale RESERVED redemptions. */
  readonly stale: Id<'Order'>[] = [];
  readonly staleRequests: { before: Temporal.Instant; limit: number; after?: Id<'Order'> }[] = [];
  readonly settlements: { orderId: Id<'Order'>; outcome: RedemptionSettlement }[] = [];

  staleRedemptions(
    _context: CallContext,
    request: {
      readonly before: Temporal.Instant;
      readonly limit: number;
      readonly after?: Id<'Order'>;
    },
  ): Promise<Result<readonly Id<'Order'>[], RedemptionSweepFailure>> {
    this.staleRequests.push({ ...request });
    const { after } = request;
    const ids = [...this.stale].sort().filter((id) => after === undefined || id > after);
    return Promise.resolve(ok(ids.slice(0, request.limit)));
  }

  settleRedemptions(
    _context: CallContext,
    request: { readonly orderId: Id<'Order'>; readonly outcome: RedemptionSettlement },
  ): Promise<
    Result<
      { readonly outcome: 'confirmed' | 'released' | 'nothing' | 'already-handled' },
      RedemptionSweepFailure
    >
  > {
    this.settlements.push({ ...request });
    return Promise.resolve(
      ok({ outcome: request.outcome === 'paid' ? ('confirmed' as const) : ('released' as const) }),
    );
  }

  describeOffer(): Promise<Result<null, PromotionsFacadeFailure>> {
    return Promise.resolve(ok(null));
  }

  siteOffers(): Promise<Result<ReadonlyMap<string, never>, PromotionsFacadeFailure>> {
    return Promise.resolve(ok(new Map<string, never>()));
  }

  advertisableOffers(): Promise<
    Result<{ readonly offers: readonly never[]; readonly more: boolean }, PromotionsFacadeFailure>
  > {
    return Promise.resolve(ok({ offers: [], more: false }));
  }

  salePrices(): Promise<Result<ReadonlyMap<string, never>, PromotionsFacadeFailure>> {
    return Promise.resolve(ok(new Map<string, never>()));
  }

  automaticDiscount(): Promise<Result<null, PromotionsFacadeFailure>> {
    return Promise.resolve(ok(null));
  }

  liveOffers(): Promise<Result<readonly never[], PromotionsFacadeFailure>> {
    return Promise.resolve(ok([]));
  }

  storeOffers(): Promise<Result<readonly never[], PromotionsFacadeFailure>> {
    return Promise.resolve(ok([]));
  }

  /** Zone code to the threshold the fake advertises; an unlisted zone has none. */
  readonly freeShippingThresholds = new Map<string, bigint>();
  freeShippingCurrency = 'AUD';
  /**
   * Set: the per-seller mode, each seller's threshold (a seller missing uses
   * `freeShippingSellerDefault`). Null: the whole-cart mode of the zone map above.
   */
  freeShippingPerSeller: Map<string, bigint> | null = null;
  freeShippingSellerDefault: bigint | null = null;

  freeShippingTerms(
    _context: CallContext,
    ask: { readonly zoneCode: string; readonly sellerIds: readonly Id<'Seller'>[] },
  ): Promise<Result<FreeDeliveryTerms | null, PromotionsFacadeFailure>> {
    const currency = this.freeShippingCurrency;
    if (this.freeShippingPerSeller !== null) {
      const sellers = new Map<Id<'Seller'>, Money>();
      for (const sellerId of ask.sellerIds) {
        const minor = this.freeShippingPerSeller.get(sellerId) ?? this.freeShippingSellerDefault;
        if (minor !== null) sellers.set(sellerId, { amount: minor, currency });
      }
      return Promise.resolve(ok({ mode: 'per-seller' as const, sellers }));
    }
    const minor = this.freeShippingThresholds.get(ask.zoneCode);
    return Promise.resolve(
      ok(
        minor === undefined
          ? null
          : { mode: 'whole-cart' as const, threshold: { amount: minor, currency } },
      ),
    );
  }

  saleScopes(): Promise<Result<readonly never[], PromotionsFacadeFailure>> {
    return Promise.resolve(ok([]));
  }

  wasPricesEligible(
    _context: CallContext,
    asks: readonly unknown[],
  ): Promise<Result<readonly boolean[], PromotionsFacadeFailure>> {
    return Promise.resolve(ok(asks.map(() => false)));
  }

  /** The discounted cart, as promotions would answer it. */
  calculate(request: QuoteRequest): CartQuote {
    const currency = request.orderCommission.currency;
    const codeApplies = request.code !== null && this.codes.has(request.code);
    let platformLeft = request.orderCommission.amount;
    const lines = request.lines.map((line) => {
      const gross = line.unitPrice.amount * BigInt(line.quantity);
      const wanted = this.lineDiscount(line);
      const sellerShare = wanted?.sellerShare ?? 0n;
      const platformShare =
        wanted === null
          ? 0n
          : wanted.platformShare < platformLeft
            ? wanted.platformShare
            : platformLeft;
      platformLeft -= platformShare;
      const discount = sellerShare + platformShare;
      return {
        lineId: line.id,
        gross,
        discount,
        net: gross - discount,
        allocations:
          discount === 0n
            ? []
            : [
                {
                  promotionId: '01990000-0000-7000-8000-0000000c0de1',
                  layer: 'ITEM' as const,
                  amount: discount,
                  sellerShare,
                  platformShare,
                },
              ],
      };
    });
    const shipping = request.shipping.map((charge) => {
      const discount = this.shippingDiscount(charge);
      return {
        shippingId: charge.id,
        gross: charge.amount.amount,
        discount,
        net: charge.amount.amount - discount,
        reason: discount === 0n ? null : this.shippingReason(charge),
        allocations:
          discount === 0n
            ? []
            : [
                {
                  promotionId: '01990000-0000-7000-8000-0000000c0de2',
                  layer: 'SHIPPING' as const,
                  amount: discount,
                  sellerShare: 0n,
                  platformShare: discount,
                },
              ],
      };
    });
    const sum = (values: readonly bigint[]) => values.reduce((a, b) => a + b, 0n);
    const goodsDiscount = sum(lines.map((l) => l.discount));
    const sellerShare = sum(lines.flatMap((l) => l.allocations.map((a) => a.sellerShare)));
    const platformShare = sum(lines.flatMap((l) => l.allocations.map((a) => a.platformShare)));
    const shippingDiscount = sum(shipping.map((s) => s.discount));
    const goodsGross = sum(lines.map((l) => l.gross));
    const shippingGross = sum(shipping.map((s) => s.gross));
    const applied = [
      ...(goodsDiscount > 0n
        ? [
            {
              promotionId: '01990000-0000-7000-8000-0000000c0de1',
              layer: 'ITEM' as const,
              amount: goodsDiscount,
              sellerShare,
              platformShare,
            },
          ]
        : []),
      ...(shippingDiscount > 0n
        ? [
            {
              promotionId: '01990000-0000-7000-8000-0000000c0de2',
              layer: 'SHIPPING' as const,
              amount: shippingDiscount,
              sellerShare: 0n,
              platformShare: shippingDiscount,
            },
          ]
        : []),
    ];
    return {
      currency,
      lines,
      shipping,
      applied,
      code: request.code === null ? 'NONE' : codeApplies ? 'APPLIED' : 'NOT_APPLIED',
      totals: {
        goodsGross,
        goodsDiscount,
        goodsNet: goodsGross - goodsDiscount,
        sellerShare,
        platformShare,
        shippingGross,
        shippingDiscount,
        shippingNet: shippingGross - shippingDiscount,
        payable: goodsGross - goodsDiscount + shippingGross - shippingDiscount,
      },
      gifts: [],
      giftOffers: [],
      packDates: request.lines.flatMap((line) => {
        const found = this.packDate(line);
        return found === null ? [] : [{ lineId: line.id, ...found }];
      }),
      enabled: this.enabled,
      codeRefusal:
        request.code === null || codeApplies
          ? null
          : (this.refusals.get(request.code) ?? { reason: 'not-usable', remaining: null }),
      discounts: applied.map((a): BuyerDiscount => ({
        kind: a.layer === 'SHIPPING' ? 'delivery' : codeApplies ? 'code' : 'offer',
        sellerId: null,
        amount: a.amount,
      })),
    };
  }
}

const NO_KEYS = { isKnownPermissionKey: () => false };

/** Collects ordering's events, each checked against its catalogue definition as the writer does. */
export class RecordingOrderingOutbox implements OutboxWriter {
  readonly events: PendingEvent[] = [];
  append(_context: CallContext, events: readonly PendingEvent[]): Promise<void> {
    for (const event of events) {
      const definition = ORDERING_EVENTS.find((d) => d.type === event.type);
      if (definition === undefined) throw new Error(`outbox: unknown type ${event.type}`);
      const checked = encodePayload(definition.fields, event.payload, NO_KEYS);
      if (!checked.ok) throw new Error(`outbox: ${JSON.stringify(checked.error)}`);
      this.events.push(event);
    }
    return Promise.resolve();
  }
}
