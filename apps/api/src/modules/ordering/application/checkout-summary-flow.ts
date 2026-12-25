import { Logger } from '@nestjs/common';
import { err, money, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Money, Result, Temporal } from '@mondapac/shared-kernel';
import type { BuyerDiscountKind, CouponOffer, GiftOffer, PackDate } from '../../promotions';
import { NO_DISCOUNT } from '../domain/discounts';
import {
  placeOrder,
  PRICED_ONLY,
  type CodeAnswer,
  type OrderingDependencies,
  type PaymentStep,
  type PricedCheckout,
  type StartCheckoutFailure,
  type StartCheckoutInput,
} from './checkout-flow';
import type { CheckoutCredit } from './checkout-credit-flow';
import { lineKeyOf } from './checkout-pricing';

const logger = new Logger('OrderingCheckoutSummary');

// The checkout summary (BUG-054): what Pay would charge now, priced by the very checkout Pay runs
// (cart, delivery quotes, discounts, tax), stopped before anything is reserved, stored or charged.
// The page shows these figures and sends `total` back as Pay's expected total, so a discount the
// cart does not know about is on screen before the buyer pays, never only in a "total changed"
// refusal. Nothing of who funds a discount leaves the server.

/**
 * Summaries a customer may ask per attempt window: a checkout asks one per change of address,
 * delivery or cart, so this is far above a buyer's use and bounds a code-guessing loop.
 */
export const SUMMARIES_PER_WINDOW = 30;

/**
 * Cart summaries (goods only, no address) a customer may ask per window, counted apart from the
 * checkout's: the cart asks after each change of a quantity (debounced), so the number is wider.
 */
export const CART_SUMMARIES_PER_WINDOW = 60;

/** One cart line's discount in the summary (zero when none applies). */
export interface SummaryLine {
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
  readonly discount: Money;
  /**
   * The units of the line a near-expiry sale sells, with the use-by or best-before date on their
   * pack: shown before the buyer pays. Null for a line of ordinary stock only.
   */
  readonly packDate: (PackDate & { readonly units: number }) | null;
}

/**
 * How far the goods are from free delivery, as promotions' threshold for the delivery zone says.
 * The goods are counted after their discounts, as the free-shipping promotion counts them.
 */
export interface FreeDelivery {
  readonly threshold: Money;
  /** What is still to add to reach the threshold; zero once reached. */
  readonly remaining: Money;
  readonly reached: boolean;
}

/** One seller's progress to free delivery of its own delivery (the per-seller mode). */
export interface SellerFreeDelivery extends FreeDelivery {
  readonly sellerId: Id<'Seller'>;
}

/**
 * The progress card's facts: the whole order against one threshold (`freeDelivery`), or, in the
 * per-seller mode, each delivering seller against its own (`sellerFreeDelivery`); never both.
 */
export interface FreeDeliveryProgress {
  readonly freeDelivery: FreeDelivery | null;
  readonly sellerFreeDelivery: readonly SellerFreeDelivery[] | null;
}

const NO_PROGRESS: FreeDeliveryProgress = { freeDelivery: null, sellerFreeDelivery: null };

export interface CheckoutSummary {
  /** The goods at their unit prices, before discounts. */
  readonly items: Money;
  /** Off the goods. */
  readonly itemDiscount: Money;
  /** The delivery of every seller, before discounts; zero for pickups. */
  readonly delivery: Money;
  /** Off the delivery. */
  readonly deliveryDiscount: Money;
  /** All the tax of the order: the tax the prices include and any tax added on top. */
  readonly tax: Money;
  /** What Pay charges now: send it back as Pay's `expectedTotal`. */
  readonly total: Money;
  readonly lines: readonly SummaryLine[];
  /**
   * Null when there is nothing to show: no zone, no threshold, the platform's money not allowed
   * yet (the tax ruling), or every seller on pickup.
   */
  readonly freeDelivery: FreeDelivery | null;
  /**
   * The per-seller mode: each seller that delivers (not pickup), in the order of the plan, against
   * its own threshold; a seller with no threshold is left out. Null in the whole-cart mode and
   * whenever `freeDelivery` would be null for the same reasons.
   */
  readonly sellerFreeDelivery: readonly SellerFreeDelivery[] | null;
  /**
   * Every discount as the buyer reads it (the code, the first order, a seller's offers, delivery);
   * the amounts add up to `itemDiscount` plus `deliveryDiscount`.
   */
  readonly discounts: readonly SummaryDiscount[];
  /** The gifts with purchase of the stores in the cart: given, earned, or how much more to spend. */
  readonly gifts: readonly SummaryGift[];
  /** What became of the code that was asked with; null without one. */
  readonly code: CodeAnswer | null;
  /** Whether codes can work in this Market now (promotions are on): the page's code box. */
  readonly discountCodes: boolean;
  /** What the buyer could pay with store credit; null while credit cannot be used (or for a cart). */
  readonly credit: SummaryCredit | null;
  /**
   * The customer's own coupons against this order, the biggest saving first; each is used by sending
   * its `use` as the code. Null when they could not be read: the page then shows none.
   */
  readonly coupons: readonly CouponOffer[] | null;
}

/** The credit as the summary tells it, with what Pay would ask for before it is spent. */
export interface SummaryCredit extends CheckoutCredit {
  /** True: Pay asks the buyer for an emailed code first. */
  readonly needsConfirmation: boolean;
  /** Pay refuses the credit until then; null when it is not locked. */
  readonly lockedUntil: Temporal.Instant | null;
}

/** One line of the discounts; never the promotion, its group or who pays for it. */
export interface SummaryDiscount {
  readonly kind: BuyerDiscountKind;
  /** `offer` and `gift`: the seller whose offer it is; null for one of the platform. */
  readonly sellerId: Id<'Seller'> | null;
  readonly amount: Money;
}

/** A gift with purchase as the cart shows it; whether it is in stock is on its product page. */
export interface SummaryGift extends Omit<GiftOffer, 'remaining' | 'maxUnitPrice'> {
  /** `spend-more` only: what is still to add to the goods that count. */
  readonly remaining: Money | null;
  /** The highest price of one unit: a dearer size of the product is not free. */
  readonly maxPrice: Money;
}

/** The summary of the prices checkout worked out (pure, so it is tested on its own). */
export function summaryOf(
  { plan, prices, code, credit, creditSpend }: PricedCheckout,
  progress: FreeDeliveryProgress = NO_PROGRESS,
  coupons: readonly CouponOffer[] | null = [],
): CheckoutSummary {
  const { currency } = plan;
  const amount = (minor: bigint) => money(minor, currency);
  const lines = plan.sellers.flatMap((seller) => seller.lines);
  const lineDiscount = (line: (typeof lines)[number]) =>
    (prices.discounts.lines.get(lineKeyOf(line)) ?? NO_DISCOUNT).amount;
  const packDateOf = (line: (typeof lines)[number]) => {
    const found = prices.discounts.packDates.get(lineKeyOf(line));
    return found === undefined ? null : { ...found.packDate, units: found.units };
  };
  const sum = (values: Iterable<bigint>) => [...values].reduce((total, v) => total + v, 0n);
  return {
    items: amount(sum(plan.sellers.map((seller) => seller.subtotal))),
    itemDiscount: amount(sum(lines.map(lineDiscount))),
    delivery: amount(sum(plan.sellers.map((seller) => seller.shipping))),
    deliveryDiscount: amount(sum(prices.discounts.shipping.values())),
    tax: amount(
      sum([...prices.lineTax.values(), ...prices.shippingTax.values()].map((line) => line.tax)),
    ),
    total: amount(prices.total),
    lines: lines.map((line) => ({
      offerId: line.offerId,
      variantId: line.variantId,
      discount: amount(lineDiscount(line)),
      packDate: packDateOf(line),
    })),
    freeDelivery: progress.freeDelivery,
    sellerFreeDelivery: progress.sellerFreeDelivery,
    discounts: prices.discounts.named.map((discount) => ({
      kind: discount.kind,
      sellerId: discount.sellerId as Id<'Seller'> | null,
      amount: amount(discount.amount),
    })),
    gifts: prices.discounts.gifts.map(({ maxUnitPrice, ...gift }) => ({
      ...gift,
      maxPrice: amount(maxUnitPrice),
      remaining: gift.remaining === null ? null : amount(gift.remaining),
    })),
    code,
    discountCodes: prices.discounts.codesOn,
    credit:
      credit === null
        ? null
        : {
            ...credit,
            needsConfirmation: creditSpend?.code === 'confirmation-required',
            lockedUntil: creditSpend?.code === 'locked' ? creditSpend.until : null,
          },
    coupons,
  };
}

/** The progress to free delivery of a priced checkout (nulls: nothing to show). */
export async function freeDeliveryOf(
  deps: OrderingDependencies,
  context: CallContext,
  priced: PricedCheckout,
): Promise<FreeDeliveryProgress> {
  if (priced.zone === null || priced.allPickup) return NO_PROGRESS;
  const { currency, sellers } = priced.plan;
  // The goods of each seller after their discounts, as the free-shipping offer counts them.
  const netOf = (seller: (typeof sellers)[number]): bigint =>
    seller.subtotal -
    seller.lines.reduce(
      (sum, line) =>
        sum + (priced.prices.discounts.lines.get(lineKeyOf(line)) ?? NO_DISCOUNT).amount,
      0n,
    );
  const progressOf = (threshold: Money, net: bigint): FreeDelivery => {
    const left = threshold.amount > net ? threshold.amount - net : 0n;
    return { threshold, remaining: money(left, currency), reached: left === 0n };
  };
  const delivering = sellers.filter((seller) => !priced.pickupSellers.has(seller.sellerId));
  // A failed or unknown answer shows nothing: the card is a hint, never a reason to refuse.
  const asked = await deps.promotions.freeShippingTerms(context, {
    zoneCode: priced.zone,
    sellerIds: delivering.map((seller) => seller.sellerId),
  });
  if (!asked.ok || asked.value === null) return NO_PROGRESS;
  const terms = asked.value;
  if (terms.mode === 'whole-cart') {
    if (terms.threshold.currency !== currency) return NO_PROGRESS;
    const net = sellers.reduce((sum, seller) => sum + netOf(seller), 0n);
    return { freeDelivery: progressOf(terms.threshold, net), sellerFreeDelivery: null };
  }
  const perSeller: SellerFreeDelivery[] = [];
  for (const seller of delivering) {
    const threshold = terms.sellers.get(seller.sellerId);
    if (threshold === undefined || threshold.currency !== currency) continue;
    perSeller.push({ sellerId: seller.sellerId, ...progressOf(threshold, netOf(seller)) });
  }
  return {
    freeDelivery: null,
    sellerFreeDelivery: perSeller.length === 0 ? null : perSeller,
  };
}

/**
 * The customer's coupons, priced by promotions against the very cart it quoted. A hint, never a
 * reason to refuse the summary: a read that fails is null.
 */
async function couponsOf(
  deps: OrderingDependencies,
  context: CallContext,
  { prices }: PricedCheckout,
): Promise<readonly CouponOffer[] | null> {
  if (!prices.discounts.codesOn) return [];
  // The reason only: never a coupon, a code or an account.
  const warnUnread = (reason: string) =>
    logger.warn({
      msg: 'ordering.coupon-offers-unread',
      reason,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  try {
    const asked = await deps.promotions.couponOffers(context, prices.discounts.request);
    if (asked.ok) return asked.value;
    warnUnread(asked.error.code);
  } catch {
    warnUnread('error');
  }
  return null;
}

/**
 * `checkout-summary`: the checkout of {@link placeOrder} with a step that keeps the prices and
 * stops before the stock hold. Every refusal is checkout's own (the same input gives the same
 * answer as Pay would, up to the payment step), so the page can show it before Pay.
 */
export async function summariseCheckout(
  deps: OrderingDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  input: StartCheckoutInput,
): Promise<Result<CheckoutSummary, StartCheckoutFailure>> {
  // Each ask may ask the couriers again, so a customer has a number per
  // window, counted apart from Pay's (a page that asks often never throttles Pay). A counter that
  // cannot be read refuses the ask (fail closed); the page then keeps its own total.
  // No address: the cart asks for the goods only (BUG-054 part 2), on its own counter.
  const goodsOnly = input?.addressId === undefined || input.addressId === null;
  try {
    const counted = await deps.attempts.count(
      `${goodsOnly ? 'cart-summary' : 'checkout-summary'}:${context.market.marketId}:${accountId}`,
    );
    if (counted.count > (goodsOnly ? CART_SUMMARIES_PER_WINDOW : SUMMARIES_PER_WINDOW)) {
      return err({ code: 'request.throttled', retryAfterSeconds: counted.retryAfterSeconds });
    }
  } catch {
    return err({ code: 'access.unavailable' });
  }
  let priced: PricedCheckout | null = null;
  const step: PaymentStep<never> = {
    keepsRefusedCode: true,
    giftHints: true,
    goodsOnly,
    credit: 'show',
    precheck(_total, seen) {
      priced = seen;
      return Promise.resolve(PRICED_ONLY);
    },
    // Never reached: the precheck stops the checkout before anything is reserved.
    charge: () => Promise.resolve(err({ code: 'ordering.check-unavailable' } as const)),
    undo: () => Promise.resolve(),
  };
  const placed = await placeOrder(deps, context, accountId, input, step);
  if (priced !== null) {
    const [progress, coupons] = await Promise.all([
      freeDeliveryOf(deps, context, priced),
      couponsOf(deps, context, priced),
    ]);
    return ok(summaryOf(priced, progress, coupons));
  }
  // Only a refusal before the prices: a placed order here would be a fault of the step above.
  return placed.ok ? err({ code: 'ordering.check-unavailable' }) : placed;
}
