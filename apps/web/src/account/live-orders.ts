import { isOrderReference, isPartReference } from './order-reference.ts';
import { unitKey, type Departments } from '../cart/live-cart.ts';
import { isTimeZone } from '../format/instant.ts';
import type { PhotoUrl } from '../storefront/photos.ts';
import type {
  DeliveryMethod,
  PartCancelKind,
  AccountOrder,
  Money,
  OrderLine,
  OrderPart,
  OrderPartStatus,
  OrderTabCounts,
  PickupCode,
} from '../storefront/types.ts';

/** The cancel reasons of a paid order whose every part was cancelled (seller accept flow). */
const PAID_CANCEL_REASONS: ReadonlySet<string> = new Set([
  'admin-cancelled',
  'seller-rejected',
  'customer-cancelled',
  'acceptance-expired',
  'not-ready-in-time',
  'not-collected',
  'cancelled-in-parts',
]);

// The buyer's real orders (`GET /orders`, `GET /orders/:orderId`) as the account pages show them.
// Only orders that were paid are shown: an order still waiting for payment, or one whose payment
// never went through, is not one the buyer placed. Every field is checked on its own; an order the
// pages cannot show is left out, the rest of the list stays. Pure, for the server pages and tests.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const CURRENCY = /^[A-Z]{3}$/u;
const DIGITS = /^[0-9]{1,15}$/u;
const INSTANT = /^\d{4}-\d{2}-\d{2}T/u;
const METHODS: readonly DeliveryMethod[] = ['pickup', 'instant', 'same_day', 'scheduled'];

type Json = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown, max = 300): string | null =>
  typeof value === 'string' && value.trim() !== '' && value.length <= max ? value.trim() : null;

/** Whether a string is an order id (the API's UUID), the key of an order's page. */
export const isOrderId = (value: string): boolean => UUID.test(value);

function moneyOf(value: unknown): Money | null {
  if (!isRecord(value)) return null;
  const { amount, currency } = value;
  if (typeof amount !== 'string' || !DIGITS.test(amount)) return null;
  if (typeof currency !== 'string' || !CURRENCY.test(currency)) return null;
  const minor = Number(amount);
  return Number.isSafeInteger(minor) ? { amount: minor, currency } : null;
}

/** A discount: undefined when absent or zero (an order from before discounts), null when malformed. */
function optionalMoney(value: unknown): Money | null | undefined {
  if (value === undefined) return undefined;
  const money = moneyOf(value);
  if (money === null) return null;
  return money.amount === 0 ? undefined : money;
}

const PICKUP_CODE = /^[0-9]{4}$/u;

/**
 * One pickup code of the buyer's own order (`pickupCodes[]`: a part the seller marked ready and
 * that is not collected yet), by seller id; null when malformed. SECRET: never logged.
 */
export function pickupCodeOf(value: unknown): { sellerId: string; pickup: PickupCode } | null {
  if (!isRecord(value)) return null;
  const { sellerId, code, attemptsLeft, locked } = value;
  if (typeof sellerId !== 'string' || !UUID.test(sellerId)) return null;
  if (typeof code !== 'string' || !PICKUP_CODE.test(code)) return null;
  if (typeof attemptsLeft !== 'number' || !Number.isSafeInteger(attemptsLeft)) return null;
  if (attemptsLeft < 0 || attemptsLeft > 5 || typeof locked !== 'boolean') return null;
  return { sellerId: sellerId.toLowerCase(), pickup: { code, attemptsLeft, locked } };
}

/** A carrier tracking page: an absolute https URL without credentials, else null. */
function trackingUrlOf(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 500) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === ''
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

/** The ISO date (UTC) of an instant, or null. */
const dayOf = (value: unknown): string | null =>
  typeof value === 'string' && INSTANT.test(value) ? value.slice(0, 10) : null;

/** The instant itself (UTC), or undefined: the page shows its day in the Market's zone. */
const instantOf = (value: unknown): string | undefined =>
  typeof value === 'string' && INSTANT.test(value) ? value : undefined;

const CANCEL_KINDS: ReadonlySet<unknown> = new Set<PartCancelKind>([
  'admin',
  'customer',
  'seller-rejected',
  'expired',
  'not-ready',
  'uncollected',
]);

/** Who cancelled a part: the API's `cancelKind`, or undefined when it is absent or unknown. */
const cancelKindOf = (value: unknown): PartCancelKind | undefined =>
  CANCEL_KINDS.has(value) ? (value as PartCancelKind) : undefined;

/**
 * Where one part is. The API's `stage` (derived from the part's times, seller accept flow) says it
 * when it is there; a cancelled part is rejected or expired when the seller or the deadline did
 * it, else cancelled (the buyer or an admin). Without a stage (an older API) the part is told
 * from its fulfilment and `readyAt` as before: ready once the seller said so, else only paid.
 */
function partStatus(
  cancelled: boolean,
  fulfilment: unknown,
  readyAt: unknown,
  stage: unknown,
  cancelKind: PartCancelKind | undefined,
): OrderPartStatus | null {
  if (cancelled) {
    if (cancelKind === 'seller-rejected') return 'rejected';
    if (cancelKind === 'expired' || cancelKind === 'not-ready' || cancelKind === 'uncollected') {
      return 'expired';
    }
    return 'cancelled';
  }
  if (fulfilment === 'delivered') return 'delivered';
  if (fulfilment === 'shipped') return 'out-for-delivery';
  if (fulfilment !== 'to-ship') return null;
  if (stage === 'awaiting-acceptance') return 'awaiting-acceptance';
  if (stage === 'preparing') return 'preparing';
  if (stage === 'ready') return 'confirmed';
  return typeof readyAt === 'string' && INSTANT.test(readyAt) ? 'confirmed' : 'paid';
}

/** The thumbnail of a line's product (`productId`, `primaryImageId`); undefined without a photo. */
function linePhotoOf(line: Json, photo: PhotoUrl | null): string | undefined {
  const { productId, primaryImageId } = line;
  if (photo === null || typeof productId !== 'string' || typeof primaryImageId !== 'string') {
    return undefined;
  }
  return photo(productId, primaryImageId, 'thumb');
}

function lineOf(
  value: unknown,
  unnamed: string,
  departments: Departments,
  photo: PhotoUrl | null,
): OrderLine | null {
  if (!isRecord(value)) return null;
  const offerId =
    typeof value.offerId === 'string' && UUID.test(value.offerId) ? value.offerId : null;
  const variantId =
    typeof value.variantId === 'string' && UUID.test(value.variantId) ? value.variantId : null;
  const quantity = value.quantity;
  const unitPrice = moneyOf(value.unitPrice);
  if (offerId === null || variantId === null || unitPrice === null) return null;
  if (typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity < 1) return null;
  const name = text(value.productName);
  const label = text(value.variantLabel, 100);
  const imageUrl = linePhotoOf(value, photo);
  return {
    // The sell unit's cart key, so Buy again adds the same unit.
    offerId: unitKey({ offerId: offerId.toLowerCase(), variantId: variantId.toLowerCase() }),
    name: name === null ? unnamed : label === null ? name : `${name}, ${label}`,
    category:
      (typeof value.categoryId === 'string' && Object.hasOwn(departments, value.categoryId)
        ? departments[value.categoryId]
        : undefined) ?? '',
    quantity,
    unitPrice,
    ...(imageUrl === undefined ? {} : { imageUrl }),
  };
}

/** What the account shows of one order body; null when it is not a paid order it can show. */
export function accountOrderOf(
  body: unknown,
  labels: { readonly unnamedItem: string; readonly unnamedSeller: string },
  deliveredTo = '',
  departments: Departments = {},
  photo: PhotoUrl | null = null,
): AccountOrder | null {
  if (!isRecord(body)) return null;
  const orderId = typeof body.orderId === 'string' && UUID.test(body.orderId) ? body.orderId : null;
  const placedOn = dayOf(body.confirmedAt);
  // Never paid (still waiting, expired, payment failed): not an order the buyer placed.
  if (orderId === null || placedOn === null || !Array.isArray(body.sellerOrders)) return null;
  // The reference is the API's (unique); an order without a readable one is not shown wrong.
  const reference = isOrderReference(body.reference) ? body.reference : null;
  if (reference === null) return null;
  if (body.status !== 'confirmed' && body.status !== 'cancelled') return null;
  // A paid order whose every part was cancelled (an admin's Cancel and refund, the shops'
  // rejections, the buyer's own cancels, the shops not answering in time, or a mix) keeps the status confirmed and says so in its
  // cancel reason; each cancelled part carries its own cancellation time.
  const cancelled =
    body.status === 'cancelled' ||
    (typeof body.cancelReason === 'string' && PAID_CANCEL_REASONS.has(body.cancelReason));
  const notes = isRecord(body.sellerNotes) ? body.sellerNotes : {};
  // The API answers a code only to the buyer who placed the order (BUG-050). A malformed one is
  // left out: the order still shows, without that code.
  const codes = new Map<string, PickupCode>();
  for (const entry of Array.isArray(body.pickupCodes) ? body.pickupCodes : []) {
    const found = pickupCodeOf(entry);
    if (found !== null) codes.set(found.sellerId, found.pickup);
  }
  // The carrier's tracking pages of the shipped parts (`trackingLinks[]`), by seller id: an own
  // order has one part per seller, and the API's own-order parts carry no seller order id (BUG-055).
  // A malformed or non-https link is left out: the part still shows, without a Track link.
  const tracking = new Map<string, string>();
  for (const entry of Array.isArray(body.trackingLinks) ? body.trackingLinks : []) {
    if (!isRecord(entry) || typeof entry.sellerId !== 'string') continue;
    const url = trackingUrlOf(entry.url);
    if (url !== null) tracking.set(entry.sellerId.toLowerCase(), url);
  }
  // Until when each ready pickup part can be collected (`pickupDeadlines[]`), by seller id.
  const deadlines = new Map<string, string>();
  for (const entry of Array.isArray(body.pickupDeadlines) ? body.pickupDeadlines : []) {
    if (!isRecord(entry) || typeof entry.sellerId !== 'string') continue;
    const collectBy = instantOf(entry.collectBy);
    if (collectBy !== undefined && !Number.isNaN(Date.parse(collectBy))) {
      deadlines.set(entry.sellerId.toLowerCase(), collectBy);
    }
  }
  // The parts their courier will bring late (`deliveryDelays[]`), by seller id.
  const delays = new Map<string, NonNullable<OrderPart['delay']>>();
  for (const entry of Array.isArray(body.deliveryDelays) ? body.deliveryDelays : []) {
    if (!isRecord(entry) || typeof entry.sellerId !== 'string') continue;
    const expectedAt = instantOf(entry.estimatedArrivalAt);
    if (expectedAt === undefined || Number.isNaN(Date.parse(expectedAt))) continue;
    if (isTimeZone(entry.zone)) {
      delays.set(entry.sellerId.toLowerCase(), { expectedAt, zone: entry.zone });
    }
  }
  const parts: OrderPart[] = [];
  for (const seller of body.sellerOrders) {
    if (!isRecord(seller) || !Array.isArray(seller.lines)) return null;
    const sellerId = typeof seller.sellerId === 'string' ? seller.sellerId : null;
    const cancelKind = cancelKindOf(seller.cancelKind);
    const status = partStatus(
      cancelled || (typeof seller.cancelledAt === 'string' && INSTANT.test(seller.cancelledAt)),
      seller.fulfilment,
      seller.readyAt,
      seller.stage,
      cancelKind,
    );
    const sellerOrderId =
      typeof seller.sellerOrderId === 'string' && UUID.test(seller.sellerOrderId)
        ? seller.sellerOrderId.toLowerCase()
        : undefined;
    const deliveryMethod = METHODS.find((method) => method === seller.deliveryMethod) ?? null;
    const deliveryFee = moneyOf(seller.shipping);
    const discount = optionalMoney(seller.discount);
    const deliveryDiscount = optionalMoney(seller.shippingDiscount);
    const lines = seller.lines.map((line) => lineOf(line, labels.unnamedItem, departments, photo));
    if (!isPartReference(seller.reference)) return null;
    if (sellerId === null || status === null || deliveryMethod === null || deliveryFee === null) {
      return null;
    }
    // A discount the page cannot read, or one larger than what it comes off, is not shown wrong.
    if (discount === null || deliveryDiscount === null) return null;
    if (deliveryDiscount !== undefined && deliveryDiscount.amount > deliveryFee.amount) return null;
    if (lines.length === 0 || lines.some((line) => line === null)) return null;
    const items = (lines as OrderLine[]).reduce(
      (sum, line) => sum + line.unitPrice.amount * line.quantity,
      0,
    );
    if (discount !== undefined && discount.amount > items) return null;
    const deliveredOn = status === 'delivered' ? dayOf(seller.deliveredAt) : null;
    const deliveredAt = status === 'delivered' ? instantOf(seller.deliveredAt) : undefined;
    const note = text(notes[sellerId], 200);
    // A code opens only a ready pickup part that is not collected or cancelled.
    const waiting = deliveryMethod === 'pickup' && status === 'confirmed';
    const pickup = waiting ? codes.get(sellerId.toLowerCase()) : undefined;
    const collectBy = waiting ? deadlines.get(sellerId.toLowerCase()) : undefined;
    const trackingUrl = tracking.get(sellerId.toLowerCase());
    const over = status === 'delivered' || status === 'cancelled' || status === 'rejected';
    const delay = over || status === 'expired' ? undefined : delays.get(sellerId.toLowerCase());
    parts.push({
      sellerId,
      ...(sellerOrderId === undefined ? {} : { sellerOrderId }),
      ...(cancelKind === undefined ? {} : { cancelKind }),
      reference: seller.reference,
      sellerName: text(seller.storeName) ?? labels.unnamedSeller,
      status,
      deliveryMethod,
      ...(deliveredOn === null ? {} : { deliveredOn }),
      ...(deliveredOn === null || deliveredAt === undefined ? {} : { deliveredAt }),
      deliveryFee,
      ...(discount === undefined ? {} : { discount }),
      ...(deliveryDiscount === undefined ? {} : { deliveryDiscount }),
      ...(note === null ? {} : { note }),
      ...(pickup === undefined ? {} : { pickup }),
      ...(collectBy === undefined ? {} : { collectBy }),
      ...(trackingUrl === undefined ? {} : { trackingUrl }),
      ...(delay === undefined ? {} : { delay }),
      lines: lines as OrderLine[],
    });
  }
  const [first, ...rest] = parts;
  if (first === undefined) return null;
  const allDelivered = parts.every((part) => part.status === 'delivered');
  const tax = moneyOf(body.tax);
  // An older API says nothing of store credit. One the page cannot read is not shown wrong.
  const credit = optionalMoney(body.storeCredit);
  const card = moneyOf(body.cardAmount);
  if (credit === null || (credit !== undefined && card === null)) return null;
  return {
    id: orderId.toLowerCase(),
    reference,
    placedOn,
    placedAt: placedOn === null ? undefined : instantOf(body.confirmedAt),
    status: cancelled ? 'cancelled' : allDelivered ? 'delivered' : 'in-progress',
    deliveredTo,
    parts: [first, ...rest],
    ...(credit === undefined || card === null ? {} : { paid: { credit, card } }),
    includedTax: tax ?? { amount: 0, currency: first.deliveryFee.currency },
    ...(tax === null ? { taxKnown: false } : {}),
  };
}

/** Whether the buyer still has a part to collect in person: then the shop's address is shown. */
export const toCollect = (part: Pick<OrderPart, 'deliveryMethod' | 'status'>): boolean =>
  part.deliveryMethod === 'pickup' &&
  (part.status === 'paid' ||
    part.status === 'awaiting-acceptance' ||
    part.status === 'preparing' ||
    part.status === 'confirmed');

const ADDRESS_LINES = 10;

/** One address as display lines, or null when it is not one the page can show. */
function addressLinesOf(value: unknown): readonly string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > ADDRESS_LINES) return null;
  const lines = value.map((line) => text(line, 400));
  return lines.some((line) => line === null) ? null : (lines as string[]);
}

/**
 * The order with where each part still to collect is collected (`GET
 * /orders/:orderId/pickup-addresses`). `body` null means that read failed: those parts say the
 * address cannot be shown now. A part the API answers no entry for (refunded meanwhile) shows none.
 */
export function withPickupAddresses(order: AccountOrder, body: unknown): AccountOrder {
  const answered = isRecord(body) && Array.isArray(body.pickupAddresses);
  const found = new Map<string, readonly string[] | null>();
  for (const entry of answered ? (body.pickupAddresses as unknown[]) : []) {
    if (isRecord(entry) && typeof entry.sellerId === 'string') {
      found.set(entry.sellerId.toLowerCase(), addressLinesOf(entry.lines));
    }
  }
  const [first, ...rest] = order.parts.map((part): OrderPart => {
    if (!toCollect(part)) return part;
    const address = answered ? found.get(part.sellerId.toLowerCase()) : null;
    return address === undefined ? part : { ...part, pickupAddress: address };
  });
  return first === undefined ? order : { ...order, parts: [first, ...rest] };
}

/** The tab counts of `GET /orders/counts`; null when the body is not four whole numbers. */
export function orderTabCountsOf(body: unknown): OrderTabCounts | null {
  if (!isRecord(body)) return null;
  const whole = (value: unknown): number | null =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
  const all = whole(body.all);
  const inProgress = whole(body.inProgress);
  const delivered = whole(body.delivered);
  const cancelled = whole(body.cancelled);
  if (all === null || inProgress === null || delivered === null || cancelled === null) return null;
  return { all, 'in-progress': inProgress, delivered, cancelled };
}

/** The account's orders of a `GET /orders` page, newest first; null when it is not one. */
export function accountOrdersOf(
  body: unknown,
  labels: { readonly unnamedItem: string; readonly unnamedSeller: string },
  departments: Departments = {},
  photo: PhotoUrl | null = null,
): AccountOrder[] | null {
  if (!isRecord(body) || !Array.isArray(body.orders)) return null;
  return body.orders.flatMap((order) => {
    const shown = accountOrderOf(order, labels, '', departments, photo);
    return shown === null ? [] : [shown];
  });
}

/** The delivery address of an order body (`shipTo`), as one line; empty when there is none. */
export function shipToLine(body: unknown): string {
  if (!isRecord(body) || !isRecord(body.shipTo)) return '';
  const to = body.shipTo;
  const first = text(to.recipientFirstName);
  const last = text(to.recipientLastName);
  const line1 = text(to.line1);
  const suburb = text(to.suburb);
  const postcode = text(to.postcode, 16);
  if (first === null || last === null || line1 === null || suburb === null || postcode === null)
    return '';
  const line2 = text(to.line2);
  const region = text(to.region, 40);
  const street = line2 === null ? line1 : `${line1}, ${line2}`;
  return `${first} ${last}: ${street}, ${suburb}${region === null ? '' : ` ${region}`} ${postcode}`;
}
