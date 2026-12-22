// The buyer service cards of the assistant (stage 4): whether the Market delivers to a postcode, a
// product's or store's published rating, the live automatic offers and the buyer's own orders. The
// server builds them from shipping, reviews, promotions and ordering; the widget only checks and
// shows them. Nothing here changes anything: they are read cards (ADR-0019 R4). Every field is
// checked on its own: a bad field drops the field or the card, never guesses (R9).

import {
  id,
  isRecord,
  moneyOf,
  optionalMoney,
  text,
  whole,
  type CardMoney,
} from './card-values.ts';

/** The store slug the storefront's own store page accepts (`/s/<slug>`, at most 50 characters). */
const STORE_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** A postcode as the server checked it: letters, digits and one space, upper case. */
const POSTCODE = /^[A-Z0-9](?:[A-Z0-9 ]{1,8})[A-Z0-9]$/;
/** An order reference as ordering writes it (`MP-7K2QX`-like). */
const REFERENCE = /^[A-Z0-9]{2,4}(?:-[A-Z0-9]{2,8}){1,3}$/;
const OFFERS_MAX = 6;
const ORDERS_MAX = 5;
const PARTS_MAX = 10;
const COUNT_MAX = 10_000_000;

export interface DeliveryAreaCardView {
  readonly kind: 'delivery-area';
  readonly postcode: string;
  readonly delivers: boolean;
  readonly areaName: string | null;
  readonly store: {
    readonly slug: string;
    readonly name: string;
    readonly serves: boolean;
  } | null;
}

export interface RatingCardView {
  readonly kind: 'rating';
  readonly subject: 'product' | 'seller';
  readonly count: number;
  /** Hundredths of a star; null while nothing is shown. */
  readonly averageTimes100: number | null;
  /** Reviews of 1 to 5 stars, in that order; null while nothing is shown. */
  readonly histogram: readonly number[] | null;
  readonly shown: boolean;
}

export type OfferReward =
  | { readonly kind: 'percent'; readonly bps: number }
  | { readonly kind: 'fixed'; readonly amount: CardMoney };

export interface OfferLineView {
  readonly promotionId: string;
  readonly reward: OfferReward;
  readonly cap: CardMoney | null;
  readonly minSpend: CardMoney | null;
  /** An instant; null for an offer with no end (or an unreadable one, which shows no date). */
  readonly endsAt: Date | null;
  /** The Market's IANA zone the end date is written in; null writes it in the buyer's zone. */
  readonly timeZone: string | null;
  readonly audience: 'everyone' | 'first-order' | 'returning';
  readonly oncePerCustomer: boolean;
  readonly limitedAreas: boolean;
  readonly limitedItems: boolean;
}

export interface OffersCardView {
  readonly kind: 'offers';
  /** True when the card is about one store (the offers that can apply there). */
  readonly forStore: boolean;
  readonly offers: readonly OfferLineView[];
}

export type OrderStage =
  | 'awaiting-acceptance'
  | 'preparing'
  | 'ready'
  | 'shipped'
  | 'delivered'
  | 'rejected'
  | 'expired'
  | 'cancelled';

export interface OrderStatusView {
  readonly orderId: string;
  readonly reference: string;
  readonly status: 'pending-payment' | 'confirmed' | 'cancelled';
  readonly placedAt: Date | null;
  readonly parts: readonly {
    readonly key: string;
    readonly storeName: string | null;
    /** Null for a part nobody paid for, or a stage this widget does not know. */
    readonly stage: OrderStage | null;
    readonly pickup: boolean;
  }[];
}

export interface OrderStatusCardView {
  readonly kind: 'order-status';
  readonly reference: string | null;
  readonly orders: readonly OrderStatusView[];
}

export type ServiceCard =
  DeliveryAreaCardView | RatingCardView | OffersCardView | OrderStatusCardView;

const STAGES: readonly OrderStage[] = [
  'awaiting-acceptance',
  'preparing',
  'ready',
  'shipped',
  'delivered',
  'rejected',
  'expired',
  'cancelled',
];
const STATUSES = ['pending-payment', 'confirmed', 'cancelled'] as const;
const AUDIENCES = ['everyone', 'first-order', 'returning'] as const;

const instant = (value: unknown): Date | null => {
  if (typeof value !== 'string' || value.length > 40) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** An IANA zone the browser knows, else null (the date is then written in the buyer's zone). */
function zoneOf(value: unknown): string | null {
  if (typeof value !== 'string' || !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(value))
    return null;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return value;
  } catch {
    return null;
  }
}

function deliveryAreaOf(card: Record<string, unknown>): DeliveryAreaCardView | null {
  if (typeof card.postcode !== 'string' || !POSTCODE.test(card.postcode)) return null;
  if (/ {2}/.test(card.postcode) || typeof card.delivers !== 'boolean') return null;
  let store: DeliveryAreaCardView['store'] = null;
  if (card.store !== null && card.store !== undefined) {
    const raw = card.store;
    if (!isRecord(raw)) return null;
    const name = text(raw.name, 120);
    const slug = typeof raw.slug === 'string' && raw.slug.length <= 50 ? raw.slug : '';
    if (!name || !STORE_SLUG.test(slug) || typeof raw.serves !== 'boolean') return null;
    // A store never serves a postcode the Market does not deliver to.
    store = { slug, name, serves: raw.serves && card.delivers };
  }
  return {
    kind: 'delivery-area',
    postcode: card.postcode,
    delivers: card.delivers,
    areaName: text(card.areaName, 80),
    store,
  };
}

function ratingOf(card: Record<string, unknown>): RatingCardView | null {
  if (card.subject !== 'product' && card.subject !== 'seller') return null;
  if (id(card.id) === null || typeof card.shown !== 'boolean') return null;
  const count = whole(card.count, 0, COUNT_MAX);
  if (count === null) return null;
  const average = whole(card.averageTimes100, 100, 500);
  const histogram =
    Array.isArray(card.histogram) &&
    card.histogram.length === 5 &&
    card.histogram.every((value) => whole(value, 0, COUNT_MAX) !== null)
      ? (card.histogram as number[])
      : null;
  // Shown only with a readable average and at least one rating; anything less is "none yet".
  const shown = card.shown && average !== null && count > 0;
  return {
    kind: 'rating',
    subject: card.subject,
    count,
    averageTimes100: shown ? average : null,
    histogram: shown ? histogram : null,
    shown,
  };
}

function rewardOf(value: unknown): OfferReward | null {
  if (!isRecord(value)) return null;
  if (value.kind === 'percent') {
    const bps = whole(value.bps, 1, 10_000);
    return bps === null ? null : { kind: 'percent', bps };
  }
  if (value.kind === 'fixed') {
    const amount = moneyOf(value.amount);
    return amount === null || amount.amount === 0 ? null : { kind: 'fixed', amount };
  }
  return null;
}

function offerLineOf(raw: unknown): OfferLineView | null {
  if (!isRecord(raw)) return null;
  const promotionId = id(raw.promotionId);
  const reward = rewardOf(raw.reward);
  const cap = optionalMoney(raw.cap);
  const minSpend = optionalMoney(raw.minSpend);
  // A malformed cap or minimum would hide a condition: the line is dropped, never shown without it.
  if (promotionId === null || reward === null || cap === undefined || minSpend === undefined) {
    return null;
  }
  const audience = AUDIENCES.find((value) => value === raw.audience);
  if (audience === undefined) return null;
  const flags = [raw.oncePerCustomer, raw.limitedAreas, raw.limitedItems];
  if (!flags.every((flag) => typeof flag === 'boolean')) return null;
  if (raw.endsAt !== null && instant(raw.endsAt) === null) return null;
  return {
    promotionId,
    reward,
    cap,
    minSpend,
    endsAt: instant(raw.endsAt),
    timeZone: zoneOf(raw.timeZone),
    audience,
    oncePerCustomer: raw.oncePerCustomer as boolean,
    limitedAreas: raw.limitedAreas as boolean,
    limitedItems: raw.limitedItems as boolean,
  };
}

function offersOf(card: Record<string, unknown>): OffersCardView | null {
  if (!Array.isArray(card.offers)) return null;
  if (card.sellerId !== null && id(card.sellerId) === null) return null;
  const offers: OfferLineView[] = [];
  for (const raw of (card.offers as unknown[]).slice(0, OFFERS_MAX)) {
    const line = offerLineOf(raw);
    if (line && !offers.some((offer) => offer.promotionId === line.promotionId)) offers.push(line);
  }
  return { kind: 'offers', forStore: card.sellerId !== null, offers };
}

function orderOf(raw: unknown): OrderStatusView | null {
  if (!isRecord(raw) || !Array.isArray(raw.parts)) return null;
  const orderId = id(raw.orderId);
  const status = STATUSES.find((value) => value === raw.status);
  if (orderId === null || status === undefined) return null;
  if (typeof raw.reference !== 'string' || !REFERENCE.test(raw.reference)) return null;
  const parts: OrderStatusView['parts'][number][] = [];
  for (const [at, part] of (raw.parts as unknown[]).slice(0, PARTS_MAX).entries()) {
    if (!isRecord(part)) continue;
    const sellerId = id(part.sellerId);
    if (sellerId === null) continue;
    parts.push({
      key: `${sellerId}:${at}`,
      storeName: text(part.storeName, 120),
      stage: STAGES.find((value) => value === part.stage) ?? null,
      pickup: part.deliveryMethod === 'pickup',
    });
  }
  return { orderId, reference: raw.reference, status, placedAt: instant(raw.placedAt), parts };
}

function orderStatusOf(card: Record<string, unknown>): OrderStatusCardView | null {
  if (!Array.isArray(card.orders)) return null;
  const reference =
    typeof card.reference === 'string' && REFERENCE.test(card.reference) ? card.reference : null;
  if (card.reference !== null && reference === null) return null;
  const orders: OrderStatusView[] = [];
  for (const raw of (card.orders as unknown[]).slice(0, ORDERS_MAX)) {
    const order = orderOf(raw);
    if (order && !orders.some((known) => known.orderId === order.orderId)) orders.push(order);
  }
  return { kind: 'order-status', reference, orders };
}

/** A service card from the stream, or null when it is not one (or not a readable one). */
export function serviceCardOf(card: Record<string, unknown>): ServiceCard | null {
  if (card.kind === 'delivery-area') return deliveryAreaOf(card);
  if (card.kind === 'rating') return ratingOf(card);
  if (card.kind === 'offers') return offersOf(card);
  if (card.kind === 'order-status') return orderStatusOf(card);
  return null;
}

/** The account page of one order; the id is a checked UUID, so it cannot bend the path. */
export const orderPath = (order: OrderStatusView): string => `/account/orders/${order.orderId}`;
