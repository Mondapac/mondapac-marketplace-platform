import { Logger } from '@nestjs/common';
import { err, money, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  applyRewards,
  lineCommission,
  rewardByLine,
  type CommissionRateMap,
} from '../../commission-payouts';
import type {
  BuyerDiscount,
  CodeRefusal,
  DiscountSummary,
  FreeDeliveryReason,
  GiftOffer,
  LinePackDate,
  PromotionsFacade,
  QuoteRequest,
  QuoteResult,
} from '../../promotions';
import { discountSummaryOf } from '../../promotions';
import type { SellerRegistration, TaxAnswer, TaxFacade } from '../../tax';
import {
  NO_DISCOUNT,
  taxableLineAmount,
  type LineDiscount,
  type PlatformDiscountTax,
} from '../domain/discounts';
import type { DeliveryMethod } from '../domain/delivery-method';
import type { Plan, PlannedLine } from '../domain/order';
import type { PlatformDiscountTaxRule } from './ports/platform-discount-tax-rule';

/** What pricing needs of checkout's dependencies (a narrow view, so the files form no cycle). */
export interface PricingDependencies {
  readonly promotions: PromotionsFacade;
  readonly tax: TaxFacade;
  readonly platformDiscountTax: PlatformDiscountTaxRule;
}

/** How pricing fails; each is also a failure of `pay-by-card` and of the checkout summary. */
export type PricingFailure =
  { readonly code: 'access.denied' } | { readonly code: 'ordering.check-unavailable' };

const logger = new Logger('OrderingCheckoutPricing');

// The prices of a checkout once its plan, delivery fees, commission rates and tax categories are
// known (promotions package T2): the discounts promotions quotes for the cart, then the tax of
// every line (by the Market's rule) and delivery (on what the buyer pays), then the totals.
// Run again, with the same inputs, when a redemption finds that the discounts no longer hold: the
// buyer is shown the new total and nothing is charged.

/** The key of a line in the plan: its Offer and Variant (one line each per order). */
export const lineKeyOf = (line: Pick<PlannedLine, 'offerId' | 'variantId'>): string =>
  `${line.offerId}/${line.variantId}`;

/** Quotes tried while the commission the quote was given moves (owner Q6: the cap follows it). */
const QUOTE_ATTEMPTS = 3;

/** The code a buyer typed, checked for shape only: promotions decides what it is worth. */
export function parseDiscountCode(
  raw: unknown,
): { readonly ok: true; readonly code: string | null } | { readonly ok: false } {
  if (raw === undefined || raw === null) return { ok: true, code: null };
  if (typeof raw !== 'string') return { ok: false };
  const trimmed = raw.trim();
  if (trimmed === '') return { ok: true, code: null };
  // Printable characters only, 64 at most (promotions normalises the case and the spacing).
  if (trimmed.length > 64 || !/^[\x21-\x7e]+(?: [\x21-\x7e]+)*$/u.test(trimmed)) {
    return { ok: false };
  }
  return { ok: true, code: trimmed };
}

/** What the prices of a checkout are worked out from. */
export interface PricingInput {
  readonly accountId: Id<'Account'>;
  readonly plan: Plan;
  readonly rates: CommissionRateMap;
  readonly categories: ReadonlyMap<Id<'Offer'>, string>;
  readonly products: ReadonlyMap<Id<'Offer'>, Id<'Product'>>;
  /** The buyer's delivery method per seller: a pickup has no delivery charge to discount. */
  readonly methodOf: (sellerId: Id<'Seller'>) => DeliveryMethod;
  /** The promotions delivery zone of the address (its ServiceArea); null for none. */
  readonly zone: string | null;
  readonly code: string | null;
  /** From ordering's own history only: the account has no paid order in the Market. */
  readonly isFirstOrder: boolean;
  /** Whether to ask what the buyer is told about gifts; absent is no. */
  readonly giftHints?: boolean;
}

/** The discounts of the order, as quoted, and the request they were quoted with. */
export interface OrderDiscounts {
  /** The request to repeat in the redemption (promotions prices it again under its locks). */
  readonly request: QuoteRequest;
  /** What the stored order holds; the redemption reserves exactly this or refuses. */
  readonly summary: DiscountSummary;
  /** Each line's discount and funding, by {@link lineKeyOf}. */
  readonly lines: ReadonlyMap<string, LineDiscount>;
  /** The discount on each seller's delivery price (platform-funded). */
  readonly shipping: ReadonlyMap<Id<'Seller'>, bigint>;
  /** Why each discounted delivery was discounted; a delivery with no discount is not in it. */
  readonly shippingReasons: ReadonlyMap<Id<'Seller'>, FreeDeliveryReason>;
  /** Whether the code the buyer typed gave a discount (false without a code). */
  readonly codeApplied: boolean;
  /** Why the code gave nothing, as the buyer may be told; null without one or when it applied. */
  readonly codeRefusal: CodeRefusal | null;
  /** The discounts as the buyer's summary names them; they add up to every discount above. */
  readonly named: readonly BuyerDiscount[];
  /** The gifts with purchase of the stores in the cart, as the buyer is told. */
  readonly gifts: readonly GiftOffer[];
  /** The lines a near-expiry sale sells units of, with the date on their pack, by {@link lineKeyOf}. */
  readonly packDates: ReadonlyMap<string, LinePackDate>;
  /**
   * What the sellers' commission rewards take off each line's commission, by {@link lineKeyOf}, as
   * this quote counted it (marketing 3.6). The order holds at most this; the buyer never sees it.
   */
  readonly rewards: ReadonlyMap<string, bigint>;
  /** Whether the Market's promotions are on, so whether a code can give anything at all. */
  readonly codesOn: boolean;
}

/** Whether the order took any discount (nothing to redeem otherwise). */
export const hasDiscounts = (summary: DiscountSummary): boolean =>
  summary.applied.length > 0 || summary.lines.length > 0 || summary.shipping.length > 0;

type TaxLine = TaxAnswer['lines'][number];

export interface PricedOrder {
  readonly discounts: OrderDiscounts;
  readonly lineTax: ReadonlyMap<string, TaxLine>;
  readonly shippingTax: ReadonlyMap<Id<'Seller'>, TaxLine>;
  /** The delivery price is a fleet quote with tax included, so its tax is shown, not added. */
  readonly shippingInclusive: ReadonlyMap<Id<'Seller'>, boolean>;
  /** Tax charged on top of the goods and the delivery, per seller. */
  readonly addedTax: ReadonlyMap<Id<'Seller'>, bigint>;
  /** Each seller's total: goods and delivery net of their discounts, plus the added tax. */
  readonly sellerTotals: ReadonlyMap<Id<'Seller'>, bigint>;
  readonly total: bigint;
  readonly taxStrategyId: TaxAnswer['strategyId'];
  /** The rule the lines were taxed under; null when the platform pays no discount on goods. */
  readonly platformDiscountTax: PlatformDiscountTax | null;
  /** Each seller's registration as its tax was worked out, to freeze on its seller order. */
  readonly registrations: ReadonlyMap<Id<'Seller'>, SellerRegistration>;
  /** Mondapac's own registration of the same answer, to freeze on the order. */
  readonly ownRegistration: TaxAnswer['own'];
  /** The tax on the commission of the same answer, to freeze on the order; null: none. */
  readonly commissionTax: TaxAnswer['commission'];
}

/** Every delivery is charged at a fleet's price, which includes its tax. */
const DELIVERY_TAX_INCLUSIVE = true;

const unavailable = (): Result<never, PricingFailure> =>
  err({ code: 'ordering.check-unavailable' });

/**
 * The discounts of the plan from promotions (under the buyer's `CallContext`; promotions takes
 * the customer from the session), read back into each line and delivery charge and checked: a
 * quote that does not add up is a failed check, never a guessed discount.
 */
export async function quoteDiscounts(
  deps: PricingDependencies,
  context: CallContext,
  input: PricingInput,
  lineTaxRates: readonly number[],
): Promise<Result<OrderDiscounts, PricingFailure>> {
  const { plan } = input;
  const planLines = plan.sellers.flatMap((seller) =>
    seller.lines.map((line) => ({ seller: seller.sellerId, line })),
  );
  const lineIds = new Map<string, { key: string; lineAmount: bigint }>();
  const lines: QuoteRequest['lines'][number][] = [];
  for (const [index, { seller, line }] of planLines.entries()) {
    const productId = input.products.get(line.offerId);
    const rate = input.rates.get(seller);
    if (productId === undefined || rate === undefined) return unavailable();
    const id = `line-${index}`;
    lineIds.set(id, {
      key: lineKeyOf(line),
      lineAmount: line.unitPrice.amount * BigInt(line.quantity),
    });
    lines.push({
      id,
      sellerId: seller,
      productId,
      unitPrice: line.unitPrice,
      quantity: line.quantity,
    });
  }
  // A delivery that costs something can be discounted (free shipping by zone); a pickup cannot.
  const shippingIds = new Map<string, { sellerId: Id<'Seller'>; amount: bigint }>();
  const shipping: QuoteRequest['shipping'][number][] = [];
  if (input.zone !== null) {
    for (const [index, seller] of plan.sellers.entries()) {
      if (seller.shipping <= 0n || input.methodOf(seller.sellerId) === 'pickup') continue;
      const id = `ship-${index}`;
      shippingIds.set(id, { sellerId: seller.sellerId, amount: seller.shipping });
      shipping.push({
        id,
        sellerId: seller.sellerId,
        zoneCode: input.zone,
        amount: money(seller.shipping, plan.currency),
      });
    }
  }

  // The order's commission as the ledger will post it: on each line after the seller's share of
  // its discount. The first quote is given the commission with no discount; when the shares it
  // answers move the commission and the platform funds part of the discounts, the cart is quoted
  // again with the commission those shares give (the platform's share of a discount on
  // goods is capped by it). What a
  // seller's rewards take off its commission is not there to fund a discount (marketing 3.6).
  const commissionOf = (
    sellerShares: ReadonlyMap<string, bigint>,
  ): { readonly net: bigint; readonly rewards: ReadonlyMap<string, bigint> } => {
    const priced = planLines.map(({ seller, line }, index) => ({
      seller,
      key: lineKeyOf(line),
      ...lineCommission({
        amount:
          line.unitPrice.amount * BigInt(line.quantity) - (sellerShares.get(`line-${index}`) ?? 0n),
        taxInclusive: line.taxInclusive,
        // The line's own tax rate by its category (0 when GST-free), as the ledger takes it out.
        taxBps: lineTaxRates[index]!,
        rateBps: input.rates.get(seller)!.offers.get(line.offerId)!.rateBps,
      }),
    }));
    const rewards = rewardByLine(
      plan.sellers.flatMap(({ sellerId }) =>
        applyRewards(
          priced.filter((line) => line.seller === sellerId),
          input.rates.get(sellerId)!.rewards ?? [],
        ),
      ),
    );
    const net = priced.reduce(
      (sum, line) => sum + line.commission - (rewards.get(line.key) ?? 0n),
      0n,
    );
    return { net, rewards };
  };
  let commission = commissionOf(new Map()).net;
  let covered: OrderDiscounts | null = null;
  for (let attempt = 0; attempt < QUOTE_ATTEMPTS; attempt += 1) {
    const request: QuoteRequest = {
      lines,
      shipping,
      code: input.code,
      isFirstOrder: input.isFirstOrder,
      customerAccountId: input.accountId,
      // Ordering has no test orders: a test-mode promotion never reaches a real order.
      testMode: false,
      orderCommission: money(commission, plan.currency),
    };
    const quoted = await deps.promotions.quote(
      context,
      input.giftHints === true ? { ...request, giftHints: true } : request,
    );
    if (!quoted.ok) {
      return err(
        quoted.error.code === 'access.denied'
          ? { code: 'access.denied' }
          : { code: 'ordering.check-unavailable' },
      );
    }
    const read = readQuote(quoted.value, plan.currency, lineIds, shippingIds);
    if (read === null) return unavailable();
    const { net: next, rewards } = commissionOf(read.sellerShares);
    const discounts: OrderDiscounts = {
      request,
      summary: discountSummaryOf(quoted.value),
      lines: read.lines,
      shipping: read.shipping,
      shippingReasons: read.shippingReasons,
      codeApplied: quoted.value.code === 'APPLIED',
      codeRefusal: quoted.value.codeRefusal,
      named: quoted.value.discounts,
      gifts: quoted.value.giftOffers,
      packDates: new Map(
        quoted.value.packDates.flatMap((entry) => {
          const line = lineIds.get(entry.lineId);
          return line === undefined ? [] : [[line.key, entry] as const];
        }),
      ),
      rewards,
      codesOn: quoted.value.enabled,
    };
    if (next === commission || quoted.value.totals.platformShare === 0n) return ok(discounts);
    if (next > commission) covered = discounts;
    commission = next;
  }
  // A discount that is given whole or not at all can make the shares go back and forth. The platform's
  // share of a quote is within the commission it was given, so one whose order earns more is right.
  return covered === null ? unavailable() : ok(covered);
}

/** The quote's discounts by line key and seller, or null when the answer does not add up. */
function readQuote(
  quote: QuoteResult,
  currency: string,
  lineIds: ReadonlyMap<string, { key: string; lineAmount: bigint }>,
  shippingIds: ReadonlyMap<string, { sellerId: Id<'Seller'>; amount: bigint }>,
): {
  readonly lines: ReadonlyMap<string, LineDiscount>;
  readonly sellerShares: ReadonlyMap<string, bigint>;
  readonly shipping: ReadonlyMap<Id<'Seller'>, bigint>;
  readonly shippingReasons: ReadonlyMap<Id<'Seller'>, FreeDeliveryReason>;
} | null {
  if (quote.currency !== currency) return null;
  const lines = new Map<string, LineDiscount>();
  const sellerShares = new Map<string, bigint>();
  for (const result of quote.lines) {
    const known = lineIds.get(result.lineId);
    if (known === undefined || lines.has(known.key)) return null;
    const sellerShare = result.allocations.reduce((sum, a) => sum + a.sellerShare, 0n);
    const platformShare = result.allocations.reduce((sum, a) => sum + a.platformShare, 0n);
    if (
      result.discount < 0n ||
      result.discount > known.lineAmount ||
      sellerShare < 0n ||
      platformShare < 0n ||
      sellerShare + platformShare !== result.discount
    ) {
      return null;
    }
    lines.set(
      known.key,
      result.discount === 0n
        ? NO_DISCOUNT
        : { amount: result.discount, sellerShare, platformShare },
    );
    sellerShares.set(result.lineId, sellerShare);
  }
  if (lines.size !== lineIds.size) return null;
  const shipping = new Map<Id<'Seller'>, bigint>();
  const shippingReasons = new Map<Id<'Seller'>, FreeDeliveryReason>();
  for (const result of quote.shipping) {
    const known = shippingIds.get(result.shippingId);
    if (known === undefined || shipping.has(known.sellerId)) return null;
    if (result.discount < 0n || result.discount > known.amount) return null;
    shipping.set(known.sellerId, result.discount);
    // For reports only: a reason that does not match the amount is dropped, never a failed checkout.
    if (result.discount > 0n && result.reason !== null) {
      shippingReasons.set(known.sellerId, result.reason);
    }
  }
  if (shipping.size !== shippingIds.size) return null;
  return { lines, sellerShares, shipping, shippingReasons };
}

/**
 * The tax of every product line of the plan, in plan order, and then of each seller's delivery, on
 * the amounts given. Checkout asks twice with the same lines and suppliers: before the discounts,
 * for the rates the commission cap needs, and after them, for the tax to charge. Goods are the
 * seller's supply. The delivery is the platform's (it books the fleet and charges its price, ADR-0073
 * decision 5), at the strategy's rate for no category, whatever the seller is.
 */
async function taxOf(
  deps: PricingDependencies,
  context: CallContext,
  input: PricingInput,
  amounts: {
    readonly line: (line: PlannedLine) => bigint;
    readonly shipping: (seller: Plan['sellers'][number]) => bigint;
  },
): Promise<Result<TaxAnswer, PricingFailure>> {
  const { sellers } = input.plan;
  const answer = await deps.tax.calculateTax(context, [
    ...sellers.flatMap((seller) =>
      seller.lines.map((line) => ({
        amount: amounts.line(line),
        taxInclusive: line.taxInclusive,
        categoryCode: input.categories.get(line.offerId)!,
        supplier: { kind: 'seller' as const, sellerId: seller.sellerId },
      })),
    ),
    ...sellers.map((seller) => ({
      amount: amounts.shipping(seller),
      taxInclusive: DELIVERY_TAX_INCLUSIVE,
      categoryCode: null,
      supplier: { kind: 'platform' as const },
    })),
  ]);
  if (!answer.ok) {
    return err(
      answer.error.code === 'access.denied'
        ? { code: 'access.denied' }
        : { code: 'ordering.check-unavailable' },
    );
  }
  const asked = sellers.reduce((sum, seller) => sum + seller.lines.length, 0) + sellers.length;
  const complete =
    answer.value.lines.length === asked &&
    sellers.every(({ sellerId }) => answer.value.registrations.has(sellerId));
  return complete ? ok(answer.value) : unavailable();
}

/**
 * Whether two tax answers for the same lines were worked out from the same facts: the strategy, each
 * seller's registration and period, Mondapac's own, the tax on its commission, and every rate, the
 * deliveries' too (ADR-0073 decision 2.4).
 */
const sameTaxFacts = (before: TaxAnswer, after: TaxAnswer): boolean =>
  before.strategyId === after.strategyId &&
  before.own.registered === after.own.registered &&
  before.own.periodId === after.own.periodId &&
  before.commission?.rateBps === after.commission?.rateBps &&
  before.commission?.method === after.commission?.method &&
  before.lines.every((line, index) => line.rateBps === after.lines[index]!.rateBps) &&
  [...before.registrations].every(([sellerId, { registered, periodId }]) => {
    const now = after.registrations.get(sellerId);
    return now?.registered === registered && now.periodId === periodId;
  });

/**
 * The checkout's prices: the discounts, then the tax, then each seller's total and the order's. The
 * tax of a line is on its price less the seller's own share of the discount; whether the part the
 * platform pays lowers it too is the Market's rule in force (ADR-0073, addendum of 26 Dec 2026). The
 * tax of a delivery is on what the buyer pays for it.
 */
export async function priceOrder(
  deps: PricingDependencies,
  context: CallContext,
  input: PricingInput,
): Promise<Result<PricedOrder, PricingFailure>> {
  const { plan } = input;
  const planLines = plan.sellers.flatMap((seller) => seller.lines);
  const undiscounted = await taxOf(deps, context, input, {
    line: (line) => line.unitPrice.amount * BigInt(line.quantity),
    shipping: (seller) => seller.shipping,
  });
  if (!undiscounted.ok) return undiscounted;
  // The rate of a line depends on its category and its seller only, so the commission the quote is
  // capped by is the ledger's (a line without tax keeps its whole amount as base).
  const lineRates = undiscounted.value.lines.slice(0, planLines.length);
  const discounts = await quoteDiscounts(
    deps,
    context,
    input,
    lineRates.map((line) => line.rateBps),
  );
  if (!discounts.ok) return discounts;
  const lineDiscount = (line: PlannedLine): LineDiscount =>
    discounts.value.lines.get(lineKeyOf(line)) ?? NO_DISCOUNT;
  const shippingDiscount = (sellerId: Id<'Seller'>): bigint =>
    discounts.value.shipping.get(sellerId) ?? 0n;

  // A fleet quote is a price with tax included (and so is the margin on it), so the delivery is
  // always inclusive: its tax is shown, not added.
  const shippingInclusive = new Map(
    plan.sellers.map((seller) => [seller.sellerId, DELIVERY_TAX_INCLUSIVE]),
  );
  // Asked only when it matters. No rule is no order: a default here would be a guess about tax.
  let rule: PlatformDiscountTax | null = null;
  if (planLines.some((line) => lineDiscount(line).platformShare > 0n)) {
    try {
      rule = await deps.platformDiscountTax.inForce(context);
    } catch (error) {
      logger.error({
        msg: 'ordering.platform-discount-tax-rule-missing',
        error: error instanceof Error ? error.message : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return unavailable();
    }
  }
  const taxed = await taxOf(deps, context, input, {
    line: (line) =>
      taxableLineAmount(
        {
          lineAmount: line.unitPrice.amount * BigInt(line.quantity),
          discountSellerShare: lineDiscount(line).sellerShare,
          discountPlatformShare: lineDiscount(line).platformShare,
        },
        // Without a rule no line has a platform share, so either answer gives the same amount.
        rule ?? 'does-not-reduce',
      ),
    shipping: (seller) => seller.shipping - shippingDiscount(seller.sellerId),
  });
  if (!taxed.ok) return taxed;
  // The discount quote was capped with the rates of the first answer; a strategy or a registration
  // changed in between would freeze other facts on the order (and the ledger would post another
  // commission), so the check fails rather than place an order whose cap no longer holds.
  if (!sameTaxFacts(undiscounted.value, taxed.value)) return unavailable();
  const lineTax = new Map(
    planLines.map((line, index) => [lineKeyOf(line), taxed.value.lines[index]!]),
  );
  // Refunds, credit notes and reports hold the tax inside what the buyer paid. The Market's cap on the
  // discounts of a line leaves far more than the tax; where a rate and a cap ever would not, no order
  // is placed that could not be refunded.
  const taxAbovePaid = planLines.some(
    (line) =>
      line.taxInclusive &&
      lineTax.get(lineKeyOf(line))!.tax >
        line.unitPrice.amount * BigInt(line.quantity) - lineDiscount(line).amount,
  );
  if (taxAbovePaid) {
    logger.error({ msg: 'ordering.tax-above-paid', marketId: context.market.marketId });
    return unavailable();
  }
  const shippingTax = new Map(
    plan.sellers.map((seller, index) => [
      seller.sellerId,
      taxed.value.lines[planLines.length + index]!,
    ]),
  );
  // Tax on a price that excludes it is charged on top of the goods and the shipping, per seller.
  const addedTax = new Map(
    plan.sellers.map((seller) => [
      seller.sellerId,
      seller.lines.reduce(
        (sum, line) => (line.taxInclusive ? sum : sum + lineTax.get(lineKeyOf(line))!.tax),
        0n,
      ) + (shippingInclusive.get(seller.sellerId)! ? 0n : shippingTax.get(seller.sellerId)!.tax),
    ]),
  );
  const sellerTotals = new Map(
    plan.sellers.map((seller) => [
      seller.sellerId,
      seller.subtotal -
        seller.lines.reduce((sum, line) => sum + lineDiscount(line).amount, 0n) +
        seller.shipping -
        shippingDiscount(seller.sellerId) +
        addedTax.get(seller.sellerId)!,
    ]),
  );
  const total = [...sellerTotals.values()].reduce((sum, amount) => sum + amount, 0n);
  return ok({
    discounts: discounts.value,
    lineTax,
    shippingTax,
    shippingInclusive,
    addedTax,
    sellerTotals,
    total,
    taxStrategyId: taxed.value.strategyId,
    platformDiscountTax: rule,
    registrations: taxed.value.registrations,
    ownRegistration: taxed.value.own,
    commissionTax: taxed.value.commission,
  });
}
