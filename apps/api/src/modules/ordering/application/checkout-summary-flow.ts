import { err, money, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Money, Result } from '@mondapac/shared-kernel';
import { NO_DISCOUNT } from '../domain/discounts';
import {
  placeOrder,
  PRICED_ONLY,
  type OrderingDependencies,
  type PaymentStep,
  type PricedCheckout,
  type StartCheckoutFailure,
  type StartCheckoutInput,
} from './checkout-flow';
import { lineKeyOf } from './checkout-pricing';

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
}

/** The summary of the prices checkout worked out (pure, so it is tested on its own). */
export function summaryOf(
  { plan, prices }: PricedCheckout,
  freeDelivery: FreeDelivery | null = null,
): CheckoutSummary {
  const { currency } = plan;
  const amount = (minor: bigint) => money(minor, currency);
  const lines = plan.sellers.flatMap((seller) => seller.lines);
  const lineDiscount = (line: (typeof lines)[number]) =>
    (prices.discounts.lines.get(lineKeyOf(line)) ?? NO_DISCOUNT).amount;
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
    })),
    freeDelivery,
  };
}

/** The progress to free delivery of a priced checkout (null: nothing to show). */
export async function freeDeliveryOf(
  deps: OrderingDependencies,
  context: CallContext,
  priced: PricedCheckout,
): Promise<FreeDelivery | null> {
  if (priced.zone === null || priced.allPickup) return null;
  // A failed or unknown threshold shows nothing: the card is a hint, never a reason to refuse.
  const asked = await deps.promotions.freeShippingThreshold(context, priced.zone);
  if (!asked.ok || asked.value === null) return null;
  const threshold = asked.value;
  const { currency } = priced.plan;
  if (threshold.currency !== currency) return null;
  const goods = priced.plan.sellers.reduce((sum, seller) => sum + seller.subtotal, 0n);
  const lines = priced.plan.sellers.flatMap((seller) => seller.lines);
  const off = lines.reduce(
    (sum, line) => sum + (priced.prices.discounts.lines.get(lineKeyOf(line)) ?? NO_DISCOUNT).amount,
    0n,
  );
  const net = goods - off;
  const left = threshold.amount > net ? threshold.amount - net : 0n;
  return { threshold, remaining: money(left, currency), reached: left === 0n };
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
  // Each ask may ask the couriers again and try a discount code, so a customer has a number per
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
    countsCodeAttempts: false,
    goodsOnly,
    precheck(_total, seen) {
      priced = seen;
      return Promise.resolve(PRICED_ONLY);
    },
    // Never reached: the precheck stops the checkout before anything is reserved.
    charge: () => Promise.resolve(err({ code: 'ordering.check-unavailable' } as const)),
    undo: () => Promise.resolve(),
  };
  const placed = await placeOrder(deps, context, accountId, input, step);
  if (priced !== null) return ok(summaryOf(priced, await freeDeliveryOf(deps, context, priced)));
  // Only a refusal before the prices: a placed order here would be a fault of the step above.
  return placed.ok ? err({ code: 'ordering.check-unavailable' }) : placed;
}
