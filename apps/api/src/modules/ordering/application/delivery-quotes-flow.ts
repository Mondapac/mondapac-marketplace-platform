import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Money, Result } from '@mondapac/shared-kernel';
import type { SellerDeliveryQuotes } from '../../shipping';
import { earliestScheduledStartOf, fastMethodsOpen } from '../domain/acceptance';
import { planOrder } from '../domain/order';
import {
  collectFromBy,
  earliestWindowStartBy,
  fastMethodsOpenBy,
  pickupOpenBy,
} from '../domain/store-hours';
import { goodsOfSellers } from './delivery-goods';
import {
  readShipTo,
  sellerZoneOf,
  type OrderingDependencies,
  type StartCheckoutFailure,
} from './checkout-flow';
import { readCartStoreHours, type CartStoreHours } from './store-hours-flow';

// The delivery options of the signed-in buyer's basket (delivery models, package 5): per seller,
// the four methods open or not (with the reason), the price of each delivering method (the
// fleet's quote plus the Market's margin, GST inclusive with the GST shown apart) and the
// scheduled-window facts. The quotes are asked and stored by `shipping`; checkout charges the
// stored quote, so the client never sends a price. Only the saved address's postcode, suburb and
// region go to a fleet (SHP-02/03).

/** Shipping asks at most this many sellers per call (see `shipping.quoteDeliveries`). */
const SELLERS_PER_CALL = 10;

/** The earliest window start when the business clock cannot be worked out: none is on offer. */
const FAR_FUTURE = Temporal.Instant.from('9999-12-31T00:00:00Z');

export interface DeliveryQuotesInput {
  readonly addressId: unknown;
}

/** The delivery price with its tax: `total` includes `tax`. */
export interface TaxedDeliveryPrice {
  readonly quoteId: string;
  readonly total: Money;
  readonly tax: Money;
  readonly taxRateBps: number;
  readonly etaMinutes: number | null;
  readonly validUntil: string;
}

export type MethodPrice =
  | { readonly state: 'quoted'; readonly price: TaxedDeliveryPrice }
  | { readonly state: 'no-fleet' }
  | { readonly state: 'failed' };

type ShippingAvailability = SellerDeliveryQuotes['availability'];

/**
 * A method's verdict: shipping's, or `outside-business-hours` when the seller's acceptance step
 * closes `instant` and `same_day` outside the seller's business hours (owner decision of 30 Nov
 * 2026; like `platform-off`, the buyer never sees such a method). With the Market's store hours
 * switch on, a store that does not open soon closes `pickup` the same way (ADR-0064 decision 4).
 */
export type DeliveryMethodVerdict =
  | ShippingAvailability['methods'][number]
  | {
      readonly method: 'instant' | 'same_day' | 'pickup';
      readonly available: false;
      readonly reason: 'outside-business-hours';
    };

export interface SellerDeliveryOptions {
  readonly sellerId: Id<'Seller'>;
  readonly availability: Omit<ShippingAvailability, 'methods'> & {
    readonly methods: readonly DeliveryMethodVerdict[];
  };
  /**
   * The earliest start of a scheduled window the buyer may pick (an ISO instant), so the seller
   * has the whole acceptance time before the window opens; null: no limit (Automatic acceptance).
   */
  readonly earliestWindowStart: string | null;
  /**
   * The stretches of time a scheduled window must lie whole inside, from now to the last day on
   * offer; null: no limit (the store hours switch is off, or nothing in that time is closed).
   */
  readonly scheduledOpenTimes: readonly { readonly start: string; readonly end: string }[] | null;
  /** From when a pickup can be collected, an estimate; null when there is nothing to say. */
  readonly collectFrom: string | null;
  /** The postcode where an in-person pickup is collected; null when the seller offers none. */
  readonly pickupPostcode: string | null;
  readonly prices: Readonly<Partial<Record<'instant' | 'same_day' | 'scheduled', MethodPrice>>>;
}

export type DeliveryQuotesFailure = StartCheckoutFailure;

/** What the seller's hours and acceptance step leave of its delivery methods, now. */
interface SellerLimits {
  readonly fastOpen: boolean;
  readonly pickupOpen: boolean;
  readonly earliest: string | null;
  readonly openTimes: SellerDeliveryOptions['scheduledOpenTimes'];
  readonly collectFrom: string | null;
}

const NO_LIMITS: SellerLimits = {
  fastOpen: true,
  pickupOpen: true,
  earliest: null,
  openTimes: null,
  collectFrom: null,
};

/** The limits by the store's own hours (ADR-0064); a window may start up to `daysAhead` days ahead. */
function limitsByStoreHours(
  cart: CartStoreHours,
  sellerId: Id<'Seller'>,
  now: Temporal.Instant,
  daysAhead: number,
  pickupPrepMinutes: number | null,
): SellerLimits {
  const { rules } = cart;
  const hours = cart.of(sellerId);
  if (hours === 'no-approved-seller') {
    return {
      ...NO_LIMITS,
      fastOpen: false,
      pickupOpen: false,
      earliest: FAR_FUTURE.toString(),
      openTimes: [],
    };
  }
  const earliest = earliestWindowStartBy(rules, hours, now);
  // One day more than the last start, so that a window that passes midnight is seen whole.
  const until = now.add({ hours: 24 * (daysAhead + 2) });
  const spans = hours.deliverySpans(now, until);
  const unlimited =
    spans.length === 1 && spans[0]!.start.equals(now) && spans[0]!.end.equals(until);
  const pickupOpen = pickupOpenBy(rules, hours, now, cart.pickupDaysAhead);
  return {
    fastOpen: fastMethodsOpenBy(hours, now),
    pickupOpen,
    earliest: earliest === null ? null : (earliest ?? FAR_FUTURE).toString(),
    openTimes: unlimited
      ? null
      : spans.map((span) => ({ start: span.start.toString(), end: span.end.toString() })),
    collectFrom: pickupOpen
      ? (collectFromBy(hours, now, pickupPrepMinutes)?.toString() ?? null)
      : null,
  };
}

export async function deliveryQuotes(
  deps: OrderingDependencies,
  context: CallContext,
  input: DeliveryQuotesInput,
): Promise<Result<readonly SellerDeliveryOptions[], DeliveryQuotesFailure>> {
  const address = await readShipTo(deps, context, input?.addressId);
  if (!address.ok) return address;
  const read = await deps.cart.checkoutLines(context);
  if (!read.ok) {
    if (read.error.code === 'cart.not-ready') {
      return err({ code: 'ordering.cart-not-ready', sellers: read.error.details.sellers });
    }
    return err(
      read.error.code === 'access.denied'
        ? { code: 'access.denied' }
        : { code: 'ordering.check-unavailable' },
    );
  }
  const planned = planOrder(read.value, { maxLines: deps.policy.maxLines() });
  if (!planned.ok) return err(planned.error);
  // The seller's acceptance step (owner decisions of 30 Nov 2026), read once; unreadable, no guess.
  const rules = await deps.policy.acceptanceRules(context);
  if (rules === null) return err({ code: 'ordering.check-unavailable' });
  const storeHours = rules.storeHoursEnabled
    ? await readCartStoreHours(
        deps,
        context,
        rules,
        planned.plan.sellers.map((seller) => seller.sellerId),
      )
    : undefined;
  if (storeHours === null) return err({ code: 'ordering.check-unavailable' });
  const now = deps.clock.now();
  const acceptance = new Map<Id<'Seller'>, SellerLimits>();
  for (const seller of storeHours === undefined ? planned.plan.sellers : []) {
    if (!rules.enabled) {
      acceptance.set(seller.sellerId, NO_LIMITS);
      continue;
    }
    const zone = await sellerZoneOf(deps, context, seller.sellerId);
    if (zone === null) return err({ code: 'ordering.check-unavailable' });
    const earliest = earliestScheduledStartOf(rules, now, zone);
    acceptance.set(seller.sellerId, {
      ...NO_LIMITS,
      fastOpen: fastMethodsOpen(rules, now, zone),
      // A business clock that cannot be worked out offers no window (checkout refuses them all).
      earliest: earliest === null ? null : (earliest ?? FAR_FUTURE).toString(),
    });
  }
  const dropoff = {
    postcode: address.value.postcode,
    locality: address.value.suburb,
    region: address.value.region,
  };
  const goods = await goodsOfSellers(deps, context, planned.plan.sellers);
  if (goods === null) return err({ code: 'ordering.check-unavailable' });
  const asked = planned.plan.sellers.map((seller) => ({
    sellerId: seller.sellerId,
    itemCount: seller.lines.reduce((count, line) => count + line.quantity, 0),
    declaredValueMinor: Number(seller.subtotal),
    goods: goods.get(seller.sellerId)!,
  }));
  const quotes = new Map<Id<'Seller'>, SellerDeliveryQuotes>();
  for (let from = 0; from < asked.length; from += SELLERS_PER_CALL) {
    const answer = await deps.shipping.quoteDeliveries(context, {
      sellers: asked.slice(from, from + SELLERS_PER_CALL),
      dropoff,
    });
    if (!answer.ok) {
      return err(
        answer.error.code === 'access.denied'
          ? { code: 'access.denied' }
          : { code: 'ordering.check-unavailable' },
      );
    }
    for (const [sellerId, value] of answer.value) quotes.set(sellerId, value);
  }
  if (storeHours !== undefined) {
    for (const { sellerId } of planned.plan.sellers) {
      const sellerQuotes = quotes.get(sellerId);
      if (sellerQuotes === undefined) return err({ code: 'ordering.check-unavailable' });
      acceptance.set(
        sellerId,
        limitsByStoreHours(
          storeHours,
          sellerId,
          now,
          sellerQuotes.availability.scheduledDaysAhead,
          await deps.deliveryMethods.readyPrepMinutes(context, sellerId, 'pickup', null),
        ),
      );
    }
  }
  // The GST of every quoted price, in one answer: a quote is a price with tax included, taxed at
  // the strategy's default rate (no category), shown apart from the total.
  const quoted: { sellerId: Id<'Seller'>; method: 'instant' | 'same_day' | 'scheduled' }[] = [];
  for (const seller of planned.plan.sellers) {
    const sellerQuotes = quotes.get(seller.sellerId);
    if (sellerQuotes === undefined) return err({ code: 'ordering.check-unavailable' });
    for (const method of ['instant', 'same_day', 'scheduled'] as const) {
      if (sellerQuotes.quotes[method]?.kind === 'quoted') {
        quoted.push({ sellerId: seller.sellerId, method });
      }
    }
  }
  const taxOf = new Map<string, { tax: bigint; rateBps: number }>();
  if (quoted.length > 0) {
    const taxed = await deps.tax.calculateTax(
      context,
      quoted.map(({ sellerId, method }) => {
        const quote = quotes.get(sellerId)!.quotes[method];
        return {
          amount: quote?.kind === 'quoted' ? quote.quote.total.amount : 0n,
          taxInclusive: true,
          categoryCode: null,
          // The platform books the fleet and charges its price: never the seller's supply.
          supplier: { kind: 'platform' as const },
        };
      }),
    );
    if (!taxed.ok || taxed.value.lines.length !== quoted.length) {
      return err(
        !taxed.ok && taxed.error.code === 'access.denied'
          ? { code: 'access.denied' }
          : { code: 'ordering.check-unavailable' },
      );
    }
    quoted.forEach(({ sellerId, method }, index) => {
      const line = taxed.value.lines[index]!;
      taxOf.set(`${sellerId}/${method}`, { tax: line.tax, rateBps: line.rateBps });
    });
  }
  return ok(
    planned.plan.sellers.map((seller): SellerDeliveryOptions => {
      const sellerQuotes = quotes.get(seller.sellerId)!;
      const limits = acceptance.get(seller.sellerId)!;
      const closedFast = (method: string): method is 'instant' | 'same_day' =>
        !limits.fastOpen && (method === 'instant' || method === 'same_day');
      const closed = (method: string): method is 'instant' | 'same_day' | 'pickup' =>
        closedFast(method) || (!limits.pickupOpen && method === 'pickup');
      const prices: Partial<Record<'instant' | 'same_day' | 'scheduled', MethodPrice>> = {};
      for (const method of ['instant', 'same_day', 'scheduled'] as const) {
        const quote = sellerQuotes.quotes[method];
        if (quote === undefined || closedFast(method)) continue;
        if (quote.kind !== 'quoted') {
          prices[method] = { state: quote.kind };
          continue;
        }
        const tax = taxOf.get(`${seller.sellerId}/${method}`)!;
        prices[method] = {
          state: 'quoted',
          price: {
            quoteId: quote.quote.quoteId,
            total: quote.quote.total,
            tax: { amount: tax.tax, currency: quote.quote.total.currency },
            taxRateBps: tax.rateBps,
            etaMinutes: quote.quote.etaMinutes,
            validUntil: quote.quote.validUntil.toString(),
          },
        };
      }
      return {
        sellerId: seller.sellerId,
        availability: {
          ...sellerQuotes.availability,
          methods: sellerQuotes.availability.methods.map((entry): DeliveryMethodVerdict =>
            entry.available && closed(entry.method)
              ? { method: entry.method, available: false, reason: 'outside-business-hours' }
              : entry,
          ),
        },
        earliestWindowStart: limits.earliest,
        scheduledOpenTimes: limits.openTimes,
        collectFrom: limits.collectFrom,
        pickupPostcode: sellerQuotes.pickupPostcode,
        prices,
      };
    }),
  );
}
