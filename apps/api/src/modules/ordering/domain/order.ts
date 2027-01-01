import type { PlatformDiscountTax } from './discounts';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketId, Money } from '@mondapac/shared-kernel';
import type { BuyerFirst } from './buyer-first';
import {
  CARRIER_PROBLEM_ATTENTIONS,
  type DeliveryAttention,
  type DeliveryMethod,
  type DeliveryWindow,
} from './delivery-method';
import type { OrderReferenceCode } from './order-reference';

// The order aggregate and the pure rules around it (ordering design, simplified for speed mode).
// Money is integer minor units plus a currency; prices are GST-inclusive as pricing gives them.

/**
 * The tax on Mondapac's commission as `tax` answered it at checkout: its rate, and whether it is added to
 * the commission or is inside it. Ordering keeps it for the ledger and works nothing out with it.
 */
export interface CommissionTax {
  readonly rateBps: number;
  readonly method: 'on-top' | 'included';
}

/** One buyable cart line as planning needs it (structurally the cart's checkout line). */
export interface CheckoutLine {
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
  readonly quantity: number;
  readonly state: 'buyable' | 'unavailable' | 'check-unavailable';
  readonly sellerId: Id<'Seller'> | null;
  readonly unitPrice: Money | null;
  readonly taxInclusive: boolean | null;
}

/**
 * Why a seller order's delivery was discounted, as promotions' quote said at checkout: the goods
 * reached the free delivery amount, an offer or a code gave it, or both would have. The CHECK of
 * `ordering.seller_orders` holds the same list; a membership adds its own value later.
 */
export type FreeDeliveryReason = 'threshold' | 'offer' | 'both';

export type OrderStatus = 'pending-payment' | 'confirmed' | 'cancelled';
/** `none`: no money moved; `authorised`: held on the card; `captured`: taken; `voided`: released. */
export type PaymentState = 'none' | 'authorised' | 'captured' | 'voided';
export type CancelReason =
  | 'expired'
  | 'payment-failed'
  | 'stock-unavailable'
  | 'superseded'
  | 'provider-failed'
  /** The order's discounts no longer held when promotions redeemed them (package T2). */
  | 'discount-changed';

export interface OrderLine {
  readonly id: Id<'OrderLine'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
  readonly quantity: number;
  readonly unitPrice: Money;
  /** The unit price times the quantity, before any discount. */
  readonly lineAmount: bigint;
  /**
   * The discount on the line from promotions (package T2), frozen at placement, and who funds it:
   * the seller's share lowers what the seller is paid for the line, the platform's share comes out
   * of the platform's commission. `discountAmount` = seller share + platform share, at most
   * `lineAmount`; all 0 on a line with no discount and on lines placed before discounts existed.
   * The line's tax is the tax of its `taxableLineAmount` under the order's `platformDiscountTax`.
   */
  readonly discountAmount: bigint;
  readonly discountSellerShare: bigint;
  readonly discountPlatformShare: bigint;
  readonly taxInclusive: boolean;
  readonly reservationLineId: string;
  /**
   * The commission rate in basis points, frozen at placement (COM-04): a later change of the
   * seller's or the Market's rate never touches this order. Null only on lines placed before the
   * rate was frozen.
   */
  readonly commissionRateBps: number | null;
  /**
   * Why the line carries its rate, frozen with it (customers phase 4b): `standard`, or `exclusive`
   * (the Market's lower rate for the seller's exclusive customer).
   */
  readonly commissionRateReason: 'standard' | 'exclusive';
  /**
   * On a line whose rate was lowered (`exclusive`): the rate it would have carried without it, the
   * seller's rate in force at placement, frozen with it so the ledger can show the seller's saving.
   * Absent or null on every other line (and on lines lowered before it was frozen).
   */
  readonly commissionStandardRateBps?: number | null;
  /**
   * The points of the product's category in that rate at placement (ADR-0077), in basis points: they
   * explain the rate, and nothing is worked out from them. Absent or null: none.
   */
  readonly commissionCategoryDifferenceBps?: number | null;
  /**
   * Whether the buyer was the exclusive customer of the line's seller at placement (joined through
   * its invite link), whether or not a lower rate applied. Lines before phase 4b: false.
   */
  readonly exclusiveSeller: boolean;
  /**
   * The tax rate and the tax of the line, frozen at placement from `tax` (ADR-0039 decision 4).
   * Both null only on lines placed before tax was recorded. The tax is part of `lineAmount` when
   * the price includes tax, and added on top of it otherwise.
   */
  readonly taxRateBps: number | null;
  readonly taxAmount: bigint | null;
  /**
   * The tax category code of the product, frozen with the rate at placement (catalog's published
   * revision). Null only on lines placed before it was recorded.
   */
  readonly taxCategoryCode: string | null;
}

/**
 * Whether the worker has written a paid seller order into the seller ledger (commission-payouts):
 * `pending` until it has, then `recorded`. Seller orders placed before the commission rate was
 * frozen on their lines are `not-applicable` and never reach the ledger.
 */
export type LedgerState = 'pending' | 'recorded' | 'not-applicable';

/** Where a seller order stands once it is paid: `to-ship`, then `shipped`, then `delivered`. */
export type Fulfilment = 'to-ship' | 'shipped' | 'delivered';

/**
 * The part of an order that belongs to one seller. `shipping` is the seller's flat fee as it was
 * when the order was placed (SHP-01), part of `total`, as is the tax of any line whose price
 * excludes tax (added on top of the goods). The seller records the shipment (carrier
 * and an optional tracking reference) and then the delivery, each once and in that order.
 */
/**
 * The delivery quote charged for a seller order, frozen at placement (delivery models, package
 * 5): shipping's quote id, the fleet quoted, the fleet's price, the platform's margin and the
 * instants it was asked and stopped holding. `shipping` is the buyer's price: price + margin. A
 * pickup, and an order placed before quotes were kept, have none.
 */
/** The parcel a delivery was priced for, as shipping worked it out; passed back to it as it is. */
export interface ChargedParcel {
  readonly weightGrams: number;
  readonly heaviestItemGrams: number;
  readonly volumeLitres: number;
  readonly temperature: 'ambient' | 'chilled' | 'frozen';
  readonly classes: readonly string[];
  readonly itemCount: number;
  readonly declaredValueMinor: number;
}

export interface ChargedDeliveryQuote {
  readonly quoteId: string;
  readonly fleet: string;
  readonly quoteAmount: bigint;
  readonly marginAmount: bigint;
  readonly quotedAt: Temporal.Instant;
  readonly expiresAt: Temporal.Instant;
  /** The parcel the price is for, so the same one is booked; null on orders from before it was kept. */
  readonly parcel: ChargedParcel | null;
}

export interface SellerOrder {
  readonly id: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  /**
   * The seller order's place in its order, from 1 (sellers in id order at placement); with the
   * order's reference it makes the seller order's reference (`MP-XXXX-XXXX-2`). Never changes.
   */
  readonly position: number;
  /** The goods before discounts: the sum of the lines' `lineAmount`. */
  readonly subtotal: bigint;
  readonly shipping: bigint;
  /**
   * The discounts of the seller order (package T2), frozen at placement: `discount` is the sum of
   * its lines' discounts, `shippingDiscount` what promotions took off the delivery price (always
   * platform-funded). `total` is the goods and the delivery net of both, plus any tax added on top.
   */
  readonly discount: bigint;
  readonly shippingDiscount: bigint;
  /**
   * Why the delivery was discounted, frozen at placement; null with no delivery discount, and on
   * seller orders placed before it was recorded ("Not recorded" in the delivery cost report).
   */
  readonly freeDeliveryReason: FreeDeliveryReason | null;
  /**
   * The tax on the shipping fee, frozen at placement with its rate and price basis. All three
   * are null on seller orders placed before it was recorded (unknown, never zero).
   */
  readonly shippingTaxRateBps: number | null;
  readonly shippingTax: bigint | null;
  readonly shippingTaxInclusive: boolean | null;
  /**
   * Whether the seller was registered for the Market's indirect tax when the order was placed, and the
   * opaque id of the period that said so (`tax`'s answer; ADR-0073 decision 2). Null together:
   * unknown, because the seller had no period or the order is older than the record. Never "no".
   */
  readonly sellerRegistered: boolean | null;
  readonly registrationPeriodId: Id<'TaxRegistrationPeriod'> | null;
  readonly total: bigint;
  /** Its part of the order's store credit, frozen at placement; absent means none. */
  readonly credit?: bigint;
  readonly fulfilment: Fulfilment;
  readonly carrier: string | null;
  readonly trackingRef: string | null;
  readonly shippedAt: Temporal.Instant | null;
  readonly deliveredAt: Temporal.Instant | null;
  /** When inventory was told the lines left the warehouse; null until the worker did it. */
  readonly inventoryRecordedAt: Temporal.Instant | null;
  readonly ledgerState: LedgerState;
  /** The buyer's delivery method, chosen at checkout; the seller cannot change it. */
  readonly deliveryMethod: DeliveryMethod;
  /** The buyer's window for a `scheduled` delivery (UTC instants); null for every other method. */
  readonly deliveryWindow: DeliveryWindow | null;
  /**
   * When the seller accepted the paid seller order (seller accept flow): null until then. Where the
   * Market's acceptance step is off, it is the payment time (accepted at payment); seller orders
   * paid before the step existed were given their payment time too. Ready needs it.
   */
  readonly acceptedAt: Temporal.Instant | null;
  /**
   * The seller's deadline to accept or reject, fixed at payment from the Market's rules and the
   * seller's zone (domain/acceptance.ts); null where the step is off, before payment, and on seller
   * orders paid before it existed.
   */
  readonly acceptBy: Temporal.Instant | null;
  /**
   * The time by which the seller should have accepted (seller health, late acceptance), fixed at
   * payment with `acceptBy` (domain/acceptance.ts `acceptTargetOf`); null whenever `acceptBy` is.
   */
  readonly acceptTargetAt: Temporal.Instant | null;
  /**
   * When the platform cancels it for not being ready, fixed at the acceptance from the store's own
   * hours (ADR-0064 decision 6). Null: not accepted, or accepted while the Market's store hours
   * switch was off; the deadline is then worked out at each read (`readyDeadlineOf`).
   */
  readonly readyDeadlineAt: Temporal.Instant | null;
  /** The same for a pickup its buyer does not collect, fixed at the ready mark (`collectDeadlineOf`). */
  readonly collectDeadlineAt: Temporal.Instant | null;
  /** When the seller told the platform the order is ready; null until then. */
  readonly readyAt: Temporal.Instant | null;
  /**
   * The minutes the Market gave the seller to get this order ready, frozen at placement (seller
   * health, late ready). Null for orders placed before it was recorded: they have no promise.
   */
  readonly readyPrepMinutes: number | null;
  /**
   * When the seller order was cancelled, set only while it was to-ship and (but for an uncollected
   * pickup) not ready: by an admin (Cancel and refund of the whole order, BUG-017), by its seller
   * rejecting it before accepting, by the buyer until it is ready (seller accept flow), or by the
   * platform at a deadline (phase 2; a ready pickup its buyer did not collect, part B2). Final: it is never marked ready, and
   * the worker gives its stock back. The order's stored status stays `confirmed`.
   */
  readonly cancelledAt: Temporal.Instant | null;
  /** Who cancelled it; set exactly when `cancelledAt` is (database CHECK). */
  readonly cancelKind: CancelKind | null;
  /** The seller's reason, exactly when `cancelKind` is `seller-rejected` (database CHECK). */
  readonly rejectReason: RejectReason | null;
  /**
   * Set by the platform when no carrier could take the order: it needs the platform's attention.
   * The seller is never asked to deliver instead.
   */
  readonly deliveryAttention: DeliveryAttention | null;
  /** The quote the buyer was charged for delivery; null for a pickup and for older orders. */
  readonly deliveryQuote: ChargedDeliveryQuote | null;
  /**
   * Whether this was the buyer's first paid order in the Market and with this seller (dashboards
   * v2), frozen in the unit that confirms the payment. Null until paid, and on seller orders paid
   * before the flags were recorded that the backfill could not see (unknown, never guessed).
   */
  readonly buyerFirst: BuyerFirst | null;
}

/**
 * Where the order goes (customers package 2): a fixed copy of the address the customer picked at
 * checkout, so a later change or removal in the address book never touches a placed order.
 * PERSONAL DATA: never logged, never in an event or an error.
 */
export interface ShipTo {
  readonly recipientFirstName: string;
  readonly recipientLastName: string;
  readonly phone: string;
  readonly line1: string;
  readonly line2: string | null;
  readonly suburb: string;
  readonly region: string | null;
  readonly postcode: string;
  readonly deliveryNotes: string | null;
  /** ISO 3166 country of the address. */
  readonly countryCode: string;
  /**
   * The customer's note to each seller of the order (plain text, 1 to 200 characters), keyed by
   * seller id; absent when none was written. Sealed with the address, so erasure removes it too;
   * a seller reads only its own.
   */
  readonly sellerNotes?: Readonly<Record<string, string>>;
}

/** The longest note a customer may leave for one seller, in characters. */
export const SELLER_NOTE_MAX = 200;
/** No order has more seller orders than this; a larger notes object is refused whole. */
const SELLER_NOTES_MAX = 50;

/**
 * Parses the `sellerNotes` of a checkout: absent, or an object of seller id to text. Each note is
 * trimmed (CRLF becomes LF); an empty one is dropped; one over {@link SELLER_NOTE_MAX} characters,
 * or with a control or invisible format character other than a line break, is refused. Ids are checked by the caller against the order's sellers.
 */
export function parseSellerNotes(
  value: unknown,
): { ok: true; notes: ReadonlyMap<string, string> } | { ok: false; path: string; code: string } {
  if (value === undefined || value === null) return { ok: true, notes: new Map() };
  if (typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, path: 'sellerNotes', code: 'type' };
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > SELLER_NOTES_MAX) return { ok: false, path: 'sellerNotes', code: 'range' };
  const notes = new Map<string, string>();
  for (const [sellerId, raw] of entries) {
    // The path never echoes a key that is not an id.
    const path = /^[0-9a-f-]{36}$/u.test(sellerId) ? `sellerNotes.${sellerId}` : 'sellerNotes';
    if (path === 'sellerNotes') return { ok: false, path, code: 'format' };
    if (typeof raw !== 'string') return { ok: false, path, code: 'type' };
    const note = raw.replace(/\r\n/gu, '\n').trim();
    // Line breaks are the only control allowed. Invisible format characters (bidi overrides,
    // zero-width spaces) and the Unicode line and paragraph separators are refused, so a note
    // reads on the seller's page as it was written; the zero-width joiner stays for emoji.
    if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(note.replace(/[\n\u200d]/gu, ''))) {
      return { ok: false, path, code: 'format' };
    }
    if ([...note].length > SELLER_NOTE_MAX) return { ok: false, path, code: 'length' };
    if (note !== '') notes.set(sellerId, note);
  }
  return { ok: true, notes };
}

export interface OrderState {
  readonly id: Id<'Order'>;
  /** The order's reference (see order-reference.ts): unique in the Market, set once at placement. */
  readonly reference: OrderReferenceCode;
  readonly marketId: MarketId;
  readonly accountId: Id<'Account'>;
  readonly status: OrderStatus;
  readonly cancelReason: CancelReason | null;
  readonly paymentState: PaymentState;
  readonly total: Money;
  /**
   * The part of `total` paid with store credit (marketing 3.1), frozen at placement; the card pays the
   * rest. Read it with {@link creditOf}: absent means none.
   */
  readonly credit?: bigint;
  readonly reservationId: string;
  readonly stripeIdempotencyKey: string;
  readonly stripePaymentIntentId: string | null;
  readonly paymentExpiresAt: Temporal.Instant;
  readonly createdAt: Temporal.Instant;
  readonly confirmedAt: Temporal.Instant | null;
  readonly cancelledAt: Temporal.Instant | null;
  readonly version: number;
  /**
   * The tax strategy the order's tax was worked out under: its id, or null for the Market's
   * built-in one (and on orders placed before tax was recorded).
   */
  readonly taxStrategyId: Id<'TaxStrategy'> | null;
  /**
   * Whether Mondapac itself was registered for the Market's indirect tax at placement, and the opaque id
   * of the period that said so. Null together: unknown (no period, or placed before it was recorded).
   */
  readonly platformRegistered: boolean | null;
  readonly platformRegistrationPeriodId: Id<'TaxOwnRegistration'> | null;
  /**
   * The rule the tax was worked out under when the platform pays a discount on goods of the order,
   * frozen at placement; absent without such a discount.
   */
  readonly platformDiscountTax?: PlatformDiscountTax;
  /**
   * The tax on Mondapac's commission, frozen at placement: the ledger adds it to every commission of the
   * order. Absent: none, then or later (ADR-0073 decision 7.3).
   */
  readonly commissionTax?: CommissionTax;
  /**
   * The {@link ShipTo} sealed under the customer account's subject key, written once at
   * checkout; null on orders placed before the address was recorded. Erasing the account makes it
   * unreadable for ever while the order's financial record stays.
   */
  readonly shipToSealed: string | null;
  readonly sellerOrders: readonly SellerOrder[];
  readonly lines: readonly OrderLine[];
}

/** What the order pays with store credit, in minor units of its currency. */
export const creditOf = (order: Pick<OrderState, 'credit'>): bigint => order.credit ?? 0n;

/** What the card pays: the total less the store credit. */
export const cardDueOf = (order: Pick<OrderState, 'credit' | 'total'>): bigint =>
  order.total.amount - creditOf(order);

/**
 * What a seller order's shipping tax adds to the order tax: the recorded tax, or nothing for a
 * seller order placed before it was recorded.
 */
export function shippingTaxOf(seller: Pick<SellerOrder, 'shippingTax'>): bigint {
  return seller.shippingTax ?? 0n;
}

/**
 * The tax of some order lines: the sum of their frozen tax, or null when any of them was placed
 * before tax was recorded (an unknown tax is never shown as zero).
 */
export function linesTax(lines: readonly Pick<OrderLine, 'taxAmount'>[]): bigint | null {
  let sum = 0n;
  for (const line of lines) {
    if (line.taxAmount === null) return null;
    sum += line.taxAmount;
  }
  return sum;
}

/** One cart line grouped under its seller, ready to become an order line. */
export interface PlannedLine {
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
  readonly quantity: number;
  readonly unitPrice: Money;
  readonly taxInclusive: boolean;
}

export interface PlannedSeller {
  readonly sellerId: Id<'Seller'>;
  readonly lines: readonly PlannedLine[];
  readonly subtotal: bigint;
  /** The seller's flat shipping fee; 0 until {@link addShipping} sets it. */
  readonly shipping: bigint;
}

/** `total` is the sum of the seller totals (goods plus shipping). */
export interface Plan {
  readonly currency: string;
  readonly sellers: readonly PlannedSeller[];
  readonly total: bigint;
}

export type PlanFailure =
  | { readonly code: 'ordering.cart-empty' }
  | {
      readonly code: 'ordering.cart-not-purchasable';
      /** Zero-based positions of the lines that cannot be bought now. */
      readonly lineIndexes: readonly number[];
    }
  /** A line check could not be made (fail closed); the customer may try again. */
  | { readonly code: 'ordering.check-unavailable' };

/**
 * Turns the cart lines into sellers with their lines and totals. Every line must be buyable with
 * a positive price in one currency, else nothing is planned (checkout never drops a line
 * silently). Sellers are ordered by id and lines by Offer and Variant, so the same cart always
 * gives the same order of rows.
 */
export function planOrder(
  lines: readonly CheckoutLine[],
  limits: { readonly maxLines: number },
):
  { readonly ok: true; readonly plan: Plan } | { readonly ok: false; readonly error: PlanFailure } {
  if (lines.length === 0) return { ok: false, error: { code: 'ordering.cart-empty' } };
  if (lines.length > limits.maxLines) {
    return { ok: false, error: { code: 'ordering.cart-not-purchasable', lineIndexes: [] } };
  }
  if (lines.some((line) => line.state === 'check-unavailable')) {
    return { ok: false, error: { code: 'ordering.check-unavailable' } };
  }
  const bad: number[] = [];
  lines.forEach((line, index) => {
    if (
      line.state !== 'buyable' ||
      line.sellerId === null ||
      line.unitPrice === null ||
      line.unitPrice.amount <= 0n ||
      line.taxInclusive === null ||
      !Number.isSafeInteger(line.quantity) ||
      line.quantity < 1
    ) {
      bad.push(index);
    }
  });
  const currency = lines.find((line) => line.unitPrice !== null)?.unitPrice?.currency;
  if (currency !== undefined) {
    lines.forEach((line, index) => {
      if (line.unitPrice !== null && line.unitPrice.currency !== currency && !bad.includes(index)) {
        bad.push(index);
      }
    });
  }
  if (bad.length > 0 || currency === undefined) {
    return {
      ok: false,
      error: { code: 'ordering.cart-not-purchasable', lineIndexes: bad.sort((a, b) => a - b) },
    };
  }
  const bySeller = new Map<string, PlannedLine[]>();
  for (const line of lines) {
    const group = bySeller.get(line.sellerId!) ?? [];
    group.push({
      offerId: line.offerId,
      variantId: line.variantId,
      quantity: line.quantity,
      unitPrice: line.unitPrice!,
      taxInclusive: line.taxInclusive!,
    });
    bySeller.set(line.sellerId!, group);
  }
  const sellers: PlannedSeller[] = [...bySeller]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([sellerId, group]) => {
      const sorted = [...group].sort(
        (a, b) => a.offerId.localeCompare(b.offerId) || a.variantId.localeCompare(b.variantId),
      );
      return {
        sellerId: sellerId as Id<'Seller'>,
        lines: sorted,
        subtotal: sorted.reduce((sum, l) => sum + l.unitPrice.amount * BigInt(l.quantity), 0n),
        shipping: 0n,
      };
    });
  const total = sellers.reduce((sum, seller) => sum + seller.subtotal, 0n);
  return { ok: true, plan: { currency, sellers, total } };
}

/**
 * Adds each seller's flat shipping fee to the plan. A seller without a fee, or with a fee in
 * another currency, fails the whole plan (fail closed): the customer is never charged a guess.
 * An explicit zero is a fee.
 */
export function addShipping(
  plan: Plan,
  fees: ReadonlyMap<Id<'Seller'>, Money>,
):
  | { readonly ok: true; readonly plan: Plan }
  | { readonly ok: false; readonly sellerIds: readonly Id<'Seller'>[] } {
  const missing = plan.sellers
    .filter((seller) => {
      const fee = fees.get(seller.sellerId);
      return fee === undefined || fee.currency !== plan.currency || fee.amount < 0n;
    })
    .map((seller) => seller.sellerId);
  if (missing.length > 0) return { ok: false, sellerIds: missing };
  const sellers = plan.sellers.map((seller) => ({
    ...seller,
    shipping: fees.get(seller.sellerId)!.amount,
  }));
  const total = sellers.reduce((sum, seller) => sum + seller.subtotal + seller.shipping, 0n);
  return { ok: true, plan: { ...plan, sellers, total } };
}

/**
 * When the seller promised to have a paid seller order ready: the window start of a scheduled
 * order, otherwise the time the seller accepted it plus the frozen preparation minutes (seller
 * accept flow, 30 Nov 2026: the promise starts when the seller says yes; where the Market's
 * acceptance step is off the order is accepted at payment, so that is the payment time). Null
 * while the seller has not accepted it (not paid, or still waiting for its answer: the acceptance
 * deadline covers that time, not this promise) or when it has no promise (placed before the
 * minutes were recorded).
 */
export function readyByOf(
  sellerOrder: Pick<
    SellerOrder,
    'acceptedAt' | 'deliveryMethod' | 'deliveryWindow' | 'readyPrepMinutes'
  >,
): Temporal.Instant | null {
  if (sellerOrder.acceptedAt === null || sellerOrder.readyPrepMinutes === null) return null;
  if (sellerOrder.deliveryMethod === 'scheduled' && sellerOrder.deliveryWindow !== null) {
    return sellerOrder.deliveryWindow.start;
  }
  return sellerOrder.acceptedAt.add({ minutes: sellerOrder.readyPrepMinutes });
}

/**
 * How each seller order starts once paid: accepted at payment (the Market's acceptance step is
 * off), or waiting for its seller until the deadline (null when none could be worked out).
 */
export type PaidAcceptance =
  | {
      readonly kind: 'accepted-at-payment';
      /** The ready deadlines to store (ADR-0064); missing while the store hours switch is off. */
      readonly readyDeadline?: ReadonlyMap<Id<'SellerOrder'>, Temporal.Instant>;
    }
  | {
      readonly kind: 'awaiting';
      readonly acceptBy: ReadonlyMap<Id<'SellerOrder'>, Temporal.Instant | null>;
      /** The late-acceptance target of each seller order; missing means none. */
      readonly acceptTarget?: ReadonlyMap<Id<'SellerOrder'>, Temporal.Instant | null>;
    };

/** A paid seller order waiting for its seller: its deadline, and a target only with a deadline. */
function awaitingSeller(
  seller: SellerOrder,
  acceptance: Extract<PaidAcceptance, { kind: 'awaiting' }>,
): SellerOrder {
  const acceptBy = acceptance.acceptBy.get(seller.id) ?? null;
  const target = acceptBy === null ? null : (acceptance.acceptTarget?.get(seller.id) ?? null);
  return { ...seller, acceptedAt: null, acceptBy, acceptTargetAt: target };
}

/**
 * Pending to confirmed once the money is captured. Anything else is refused. Each seller order is
 * accepted at payment, or given its acceptance deadline, as `acceptance` says.
 */
export function confirmOrder(
  order: OrderState,
  now: Temporal.Instant,
  acceptance: PaidAcceptance,
): OrderState | null {
  if (order.status !== 'pending-payment') return null;
  return {
    ...order,
    status: 'confirmed',
    paymentState: 'captured',
    confirmedAt: now,
    sellerOrders: order.sellerOrders.map((seller) =>
      acceptance.kind === 'accepted-at-payment'
        ? {
            ...seller,
            acceptedAt: now,
            acceptBy: null,
            acceptTargetAt: null,
            readyDeadlineAt: acceptance.readyDeadline?.get(seller.id) ?? null,
          }
        : awaitingSeller(seller, acceptance),
    ),
  };
}

/**
 * Where one paid seller order stands, as the panels and the buyer see it (seller accept flow):
 * `awaiting-acceptance` until its seller answers, `preparing` once accepted, then `ready`,
 * `shipped`, `delivered`; once stamped cancelled (final) `rejected` (its seller), `expired` (the
 * platform: no answer by the deadline, not ready in time, or a ready pickup not collected in time)
 * or `cancelled` (an admin or the buyer). Derived from the stored
 * times, never stored itself.
 */
/**
 * Who cancelled a seller order (seller accept flow; database CHECK): an admin, its seller
 * (rejected), the buyer, or the platform: when its seller did not answer by the acceptance
 * deadline (`expired`, phase 2), did not get the accepted order ready in time (`not-ready`), or
 * its buyer did not collect the ready pickup order in time (`uncollected`, part B2).
 */
export const CANCEL_KINDS = [
  'admin',
  'seller-rejected',
  'customer',
  'expired',
  'not-ready',
  'uncollected',
] as const;
export type CancelKind = (typeof CANCEL_KINDS)[number];

/** The seller's reasons for rejecting an order, a fixed list (owner decision Q3, 30 Nov 2026). */
export const REJECT_REASONS = ['unavailable', 'closed', 'over-capacity', 'other'] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

export type SellerOrderStage =
  | 'awaiting-acceptance'
  | 'preparing'
  | 'ready'
  | 'shipped'
  | 'delivered'
  | 'rejected'
  | 'expired'
  | 'cancelled';

export function sellerOrderStage(
  sellerOrder: Pick<
    SellerOrder,
    'fulfilment' | 'cancelledAt' | 'cancelKind' | 'readyAt' | 'acceptedAt'
  >,
): SellerOrderStage {
  if (sellerOrder.fulfilment === 'delivered') return 'delivered';
  if (sellerOrder.fulfilment === 'shipped') return 'shipped';
  if (sellerOrder.cancelledAt !== null) {
    if (sellerOrder.cancelKind === 'seller-rejected') return 'rejected';
    return sellerOrder.cancelKind === 'expired' ||
      sellerOrder.cancelKind === 'not-ready' ||
      sellerOrder.cancelKind === 'uncollected'
      ? 'expired'
      : 'cancelled';
  }
  if (sellerOrder.readyAt !== null) return 'ready';
  return sellerOrder.acceptedAt === null ? 'awaiting-acceptance' : 'preparing';
}

/**
 * The seller accepts its paid seller order: only one still to ship, not cancelled and not
 * accepted yet. Anything else is null (the caller answers a repeat with the current state).
 * The deadline does not refuse a late answer here: the deadline job (phase 2) cancels an order
 * whose time ran out, under the same row lock, so whichever commits first wins.
 */
export function acceptSellerOrder(
  sellerOrder: SellerOrder,
  now: Temporal.Instant,
): SellerOrder | null {
  if (
    sellerOrder.fulfilment !== 'to-ship' ||
    sellerOrder.cancelledAt !== null ||
    sellerOrder.acceptedAt !== null
  ) {
    return null;
  }
  return { ...sellerOrder, acceptedAt: now };
}

/**
 * Pending to cancelled. A confirmed or already cancelled order is not touched. An order whose
 * payment is authorised (a confirm is in progress) is cancelled only by a caller that has just
 * voided that authorisation and says so with `paymentState` `voided`.
 */
export function cancelOrder(
  order: OrderState,
  reason: CancelReason,
  paymentState: PaymentState,
  now: Temporal.Instant,
): OrderState | null {
  if (order.status !== 'pending-payment') return null;
  if (order.paymentState === 'authorised' && paymentState !== 'voided') return null;
  return { ...order, status: 'cancelled', cancelReason: reason, paymentState, cancelledAt: now };
}

/**
 * Why the order is cancelled, as its views show it: a stored reason of a cancelled unpaid order;
 * or, for a paid order whose every seller order was cancelled (its stored status stays
 * `confirmed`), who cancelled them: `admin-cancelled` (Cancel and refund), `customer-cancelled`
 * (the buyer, before it was ready), `seller-rejected` (every seller rejected its part),
 * `acceptance-expired` (no seller answered by its deadline), `not-ready-in-time` (no seller got
 * its accepted part ready in time), `not-collected` (no ready pickup part was collected in time),
 * or `cancelled-in-parts` when the parts were cancelled by different people.
 */
export type OrderViewCancelReason =
  | CancelReason
  | 'admin-cancelled'
  | 'customer-cancelled'
  | 'seller-rejected'
  | 'acceptance-expired'
  | 'not-ready-in-time'
  | 'not-collected'
  | 'cancelled-in-parts';

const KIND_REASON: Readonly<Record<CancelKind, OrderViewCancelReason>> = {
  admin: 'admin-cancelled',
  customer: 'customer-cancelled',
  'seller-rejected': 'seller-rejected',
  expired: 'acceptance-expired',
  'not-ready': 'not-ready-in-time',
  uncollected: 'not-collected',
};

/**
 * A paid order whose every seller order is cancelled: the latest cancellation time and why, or
 * null while any part is still going (or the order was never paid). A part cancelled before its
 * kind was stored counts as an admin's.
 */
export function paidOrderCancellation(
  order: Pick<OrderState, 'status' | 'sellerOrders'>,
): { readonly at: Temporal.Instant; readonly reason: OrderViewCancelReason } | null {
  if (order.status !== 'confirmed' || order.sellerOrders.length === 0) return null;
  let latest: Temporal.Instant | null = null;
  const reasons = new Set<OrderViewCancelReason>();
  for (const seller of order.sellerOrders) {
    if (seller.cancelledAt === null) return null;
    reasons.add(KIND_REASON[seller.cancelKind ?? 'admin']);
    if (latest === null || Temporal.Instant.compare(seller.cancelledAt, latest) > 0) {
      latest = seller.cancelledAt;
    }
  }
  return {
    at: latest!,
    reason: reasons.size === 1 ? [...reasons][0]! : 'cancelled-in-parts',
  };
}

/**
 * When an admin cancelled a paid order (BUG-017): the latest cancellation time of its seller
 * orders once every one is cancelled by an admin (one unit stamps them all), else null.
 */
export function adminCancelledAt(
  order: Pick<OrderState, 'status' | 'sellerOrders'>,
): Temporal.Instant | null {
  const cancelled = paidOrderCancellation(order);
  return cancelled !== null && cancelled.reason === 'admin-cancelled' ? cancelled.at : null;
}

/** The carrier and tracking reference the seller typed in, already checked. */
export interface ShipmentInput {
  readonly carrier: string;
  readonly trackingRef: string | null;
}

/**
 * The seller tells the platform the order is ready (packed, waiting). Only a paid order still
 * `to-ship`, accepted and not ready yet can become ready; anything else is null. The seller picks
 * no method and no provider here: the buyer's method and the fleet decide.
 */
export function markReady(sellerOrder: SellerOrder, now: Temporal.Instant): SellerOrder | null {
  if (
    sellerOrder.fulfilment !== 'to-ship' ||
    sellerOrder.readyAt !== null ||
    sellerOrder.acceptedAt === null
  ) {
    return null;
  }
  return { ...sellerOrder, readyAt: now };
}

/** Records that no carrier could take the order (once; null when already recorded or shipped). */
export function markNeedsAttention(
  sellerOrder: SellerOrder,
  reason: DeliveryAttention,
): SellerOrder | null {
  if (sellerOrder.fulfilment !== 'to-ship' || sellerOrder.deliveryAttention === reason) return null;
  return { ...sellerOrder, deliveryAttention: reason };
}

/**
 * Records a carrier problem (`carrier-exception` or `carrier-cancelled`) on a to-ship or shipped
 * seller order. Null when nothing changes: delivered, cancelled, or the same reason or another
 * admin-follow-up reason is already recorded. A carrier problem replaces an earlier carrier problem.
 */
export function markCarrierProblem(
  sellerOrder: SellerOrder,
  reason: 'carrier-exception' | 'carrier-cancelled',
): SellerOrder | null {
  if (
    (sellerOrder.fulfilment !== 'to-ship' && sellerOrder.fulfilment !== 'shipped') ||
    sellerOrder.cancelledAt !== null ||
    sellerOrder.deliveryAttention === reason ||
    (sellerOrder.deliveryAttention !== null &&
      !CARRIER_PROBLEM_ATTENTIONS.includes(sellerOrder.deliveryAttention))
  ) {
    return null;
  }
  return { ...sellerOrder, deliveryAttention: reason };
}

/** The reasons an admin can clear by checking: the system cannot tell the carrier's state. */
export const CHECKABLE_ATTENTIONS: readonly DeliveryAttention[] = [
  'carrier-unknown',
  'cancel-unknown',
];

/**
 * An admin checked a part whose carrier state or cancel the system could not confirm
 * (`carrier-unknown`, `cancel-unknown`): the flag is cleared. Null for any other state. Books and
 * cancels nothing.
 */
export function markDeliveryChecked(sellerOrder: SellerOrder): SellerOrder | null {
  if (
    sellerOrder.deliveryAttention === null ||
    !CHECKABLE_ATTENTIONS.includes(sellerOrder.deliveryAttention)
  ) {
    return null;
  }
  return { ...sellerOrder, deliveryAttention: null };
}

/**
 * An admin asked the courier of a `carrier-unknown` part and it holds nothing: the part needs a
 * courier (`no-carrier`), or nothing once it is delivered, cancelled or refunded in full. Undefined
 * for any other flag.
 */
export function attentionWhenNotBooked(
  sellerOrder: SellerOrder,
  refundedInFull: boolean,
): 'no-carrier' | null | undefined {
  if (sellerOrder.deliveryAttention !== 'carrier-unknown') return undefined;
  const open =
    (sellerOrder.fulfilment === 'to-ship' || sellerOrder.fulfilment === 'shipped') &&
    sellerOrder.cancelledAt === null &&
    !refundedInFull;
  return open ? 'no-carrier' : null;
}

/** The attention a delivery or pickup leaves: a carrier problem is over, any other value stays. */
function withoutCarrierProblem(sellerOrder: SellerOrder): DeliveryAttention | null {
  const { deliveryAttention } = sellerOrder;
  return deliveryAttention !== null && CARRIER_PROBLEM_ATTENTIONS.includes(deliveryAttention)
    ? null
    : deliveryAttention;
}

/** `to-ship` to `shipped`. Anything else is refused (null): a shipment is recorded once. */
export function markShipped(
  sellerOrder: SellerOrder,
  shipment: ShipmentInput,
  now: Temporal.Instant,
): SellerOrder | null {
  if (sellerOrder.fulfilment !== 'to-ship') return null;
  return {
    ...sellerOrder,
    fulfilment: 'shipped',
    carrier: shipment.carrier,
    trackingRef: shipment.trackingRef,
    shippedAt: now,
    deliveryAttention:
      sellerOrder.deliveryAttention === 'carrier-cancelled' ? null : sellerOrder.deliveryAttention,
  };
}

/** `shipped` to `delivered`. A seller order that was never shipped cannot be delivered. */
export function markDelivered(sellerOrder: SellerOrder, now: Temporal.Instant): SellerOrder | null {
  if (sellerOrder.fulfilment !== 'shipped') return null;
  return {
    ...sellerOrder,
    fulfilment: 'delivered',
    deliveredAt: now,
    deliveryAttention: withoutCarrierProblem(sellerOrder),
  };
}

/**
 * A pickup order the seller marked ready is handed over: `to-ship` to `delivered` in one step,
 * because no carrier is ever involved (no carrier name, no tracking reference). The pickup time
 * is both the shipped and the delivered time. Anything else is refused (null): another method,
 * an order not ready yet, a cancelled one, or one that has already moved on.
 */
export function markCollected(sellerOrder: SellerOrder, now: Temporal.Instant): SellerOrder | null {
  if (
    sellerOrder.deliveryMethod !== 'pickup' ||
    // Cancelled (the platform, when the buyer did not come in time; part B2): the code is dead.
    sellerOrder.cancelledAt !== null ||
    sellerOrder.fulfilment !== 'to-ship' ||
    sellerOrder.readyAt === null
  ) {
    return null;
  }
  return { ...sellerOrder, fulfilment: 'delivered', shippedAt: now, deliveredAt: now };
}

const CARRIER = /^[\p{L}\p{N}][\p{L}\p{N} .,&'()+-]{0,58}[\p{L}\p{N}.)]$|^[\p{L}\p{N}]$/u;
/** A dot followed by two letters reads as a domain name, which a mail client may turn into a link. */
const LINK_LIKE = /\.\p{L}{2}/u;
/** A tracking reference as a seller may type it (also what the admin Shipments search accepts). */
export const TRACKING = /^[A-Za-z0-9][A-Za-z0-9 ._#-]{0,78}[A-Za-z0-9]$|^[A-Za-z0-9]$/;

/**
 * The seller's own words for a shipment, checked: a carrier name of 1 to 60 characters (letters,
 * digits and a few marks) and an optional tracking reference of 1 to 80. No markup or link can
 * pass, so the customer's page can show both as plain text.
 */
export function parseShipment(input: {
  readonly carrier: unknown;
  readonly trackingRef: unknown;
}):
  | { readonly ok: true; readonly shipment: ShipmentInput }
  | { readonly ok: false; readonly fields: readonly { path: string; code: string }[] } {
  const fields: { path: string; code: string }[] = [];
  const carrier = typeof input?.carrier === 'string' ? input.carrier.normalize('NFC').trim() : '';
  if (!CARRIER.test(carrier) || LINK_LIKE.test(carrier))
    fields.push({ path: 'carrier', code: 'format' });
  let trackingRef: string | null = null;
  if (input?.trackingRef !== undefined && input.trackingRef !== null && input.trackingRef !== '') {
    const text = typeof input.trackingRef === 'string' ? input.trackingRef.trim() : '';
    if (TRACKING.test(text) && !LINK_LIKE.test(text)) trackingRef = text;
    else fields.push({ path: 'trackingRef', code: 'format' });
  }
  return fields.length > 0
    ? { ok: false, fields }
    : { ok: true, shipment: { carrier, trackingRef } };
}
