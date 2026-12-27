import { lineLimit, type Cart } from '../cart/cart.ts';
import type { CartItem, Money } from '../storefront/types.ts';

// What the store keeps in this tab (sessionStorage) because checkout is a document of its own
// (./site-document.tsx): going there and back loads a new page, which starts with an empty memory.
// The delivery picks, notes and code have their own entry (../checkout/checkout-draft.ts). Never an
// address, an email, a token or anything of the card. A value that is not as written here is dropped.

const NOTICE_KEY = 'sf-stock-changes';
const GUEST_KEY = 'sf-guest-lists';
const ORDER_KEY = 'sf-placed-order';
const MOVING_KEY = 'sf-cart-moving';
const MAX_ENTRIES = 200;
/** How long the lines of a placed order are kept out of the cart when no event cleared it. */
export const ORDERED_LINES_MS = 10 * 60_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** A line Pay lowered because the stock ran out: units before and after (0: removed). */
export interface StockChange {
  readonly item: string;
  readonly was: number;
  readonly now: number;
}

/** The lists only this browser knows: a guest's saved items, and the cart on sample data. */
export interface GuestLists {
  readonly saved: Readonly<Record<string, CartItem>>;
  /** Units per item id; only on sample data, where no API keeps the cart. */
  readonly units: Readonly<Record<string, number>>;
}

/** The order placed last in this tab, by id only, and the cart lines (id to units) it was made of. */
export interface KeptOrder {
  readonly orderId: string;
  readonly at: number;
  readonly lines: Readonly<Record<string, number>>;
}

export const NO_LISTS: GuestLists = { saved: {}, units: {} };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.length <= 2000;

function read(key: string): unknown {
  try {
    const text = window.sessionStorage.getItem(key);
    return text === null ? null : JSON.parse(text);
  } catch {
    // Storage blocked, or not JSON: nothing was kept.
    return null;
  }
}

function write(key: string, value: object | null): void {
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage blocked or full: the page works without it.
  }
}

function moneyOf(v: unknown): Money | null {
  return isRecord(v) &&
    isCount(v.amount) &&
    typeof v.currency === 'string' &&
    /^[A-Z]{3}$/u.test(v.currency)
    ? { amount: v.amount, currency: v.currency }
    : null;
}

function itemOf(v: unknown): CartItem | null {
  if (!isRecord(v)) return null;
  const price = moneyOf(v.price);
  if (price === null || !isText(v.name) || !isText(v.sellerId) || !isText(v.category)) return null;
  return {
    name: v.name,
    sellerId: v.sellerId,
    category: v.category,
    price,
    ...(isText(v.productId) ? { productId: v.productId } : {}),
    ...(isText(v.sellerName) ? { sellerName: v.sellerName } : {}),
    ...(isCount(v.lowStock) ? { lowStock: v.lowStock } : {}),
    ...(isText(v.imageUrl) ? { imageUrl: v.imageUrl } : {}),
  };
}

/** Entries of a record whose value `parse` accepts, at most {@link MAX_ENTRIES}. */
function entriesOf<T>(v: unknown, parse: (value: unknown) => T | null): Record<string, T> {
  if (!isRecord(v)) return {};
  return Object.fromEntries(
    Object.entries(v)
      .slice(0, MAX_ENTRIES)
      .flatMap(([id, value]) => {
        const parsed = parse(value);
        return parsed === null ? [] : [[id, parsed]];
      }),
  );
}
const unitsOf = (v: unknown): number | null => (isCount(v) && v > 0 ? v : null);

/** What Pay lowered for stock, for the cart page checkout sends the buyer back to. */
export function readStockChanges(): readonly StockChange[] | null {
  const kept = read(NOTICE_KEY);
  if (!Array.isArray(kept)) return null;
  const changes = kept
    .slice(0, MAX_ENTRIES)
    .flatMap((c: unknown) =>
      isRecord(c) && isText(c.item) && isCount(c.was) && isCount(c.now)
        ? [{ item: c.item, was: c.was, now: c.now }]
        : [],
    );
  return changes.length === 0 ? null : changes;
}
export const writeStockChanges = (changes: readonly StockChange[] | null): void =>
  write(NOTICE_KEY, changes);

export function readGuestLists(): GuestLists {
  const kept = read(GUEST_KEY);
  return isRecord(kept)
    ? { saved: entriesOf(kept.saved, itemOf), units: entriesOf(kept.units, unitsOf) }
    : NO_LISTS;
}
export function writeGuestLists(lists: GuestLists): void {
  const empty = Object.keys(lists.saved).length === 0 && Object.keys(lists.units).length === 0;
  write(GUEST_KEY, empty ? null : lists);
}

/** The kept units as a cart, priced by the sample source; an item it no longer has is left out. */
export function sampleCartOf(
  units: GuestLists['units'],
  items: Readonly<Record<string, CartItem>>,
): Cart {
  return Object.fromEntries(
    Object.entries(units).flatMap(([id, quantity]) => {
      const item = Object.hasOwn(items, id) ? items[id] : undefined;
      if (item === undefined) return [];
      const limit = lineLimit(item.lowStock);
      if (limit === 0) return [];
      return [[id, { quantity: Math.min(quantity, limit), unitPrice: item.price, limit }]];
    }),
  );
}

export function readKeptOrder(): KeptOrder | null {
  const kept = read(ORDER_KEY);
  if (!isRecord(kept) || typeof kept.orderId !== 'string' || !UUID.test(kept.orderId)) return null;
  if (!isCount(kept.at)) return null;
  return { orderId: kept.orderId, at: kept.at, lines: entriesOf(kept.lines, unitsOf) };
}
export function keepOrder(orderId: string, lines: Readonly<Record<string, number>>): void {
  if (UUID.test(orderId)) write(ORDER_KEY, { orderId, at: Date.now(), lines });
}
/** The buyer changed the cart, or the order was not paid: the cart shown is the API's again. */
export function forgetOrderedLines(): void {
  const order = readKeptOrder();
  if (order !== null) write(ORDER_KEY, { ...order, lines: {} });
}
export const forgetOrder = (): void => write(ORDER_KEY, null);

/**
 * The cart lines (id to units) of the order just placed. The API empties the cart once Stripe's
 * event confirms the payment, so a page loaded before that would show the paid items again.
 */
export function orderedLines(now = Date.now()): KeptOrder['lines'] {
  const order = readKeptOrder();
  return order !== null && now - order.at >= 0 && now - order.at < ORDERED_LINES_MS
    ? order.lines
    : {};
}

/** A page that goes away with a cart change not answered yet says so to the next one. */
export const markCartMoving = (): void => write(MOVING_KEY, { v: 1 });
/** Whether the page before this one left so; read once. */
export function takeCartMoving(): boolean {
  const moving = read(MOVING_KEY) !== null;
  if (moving) write(MOVING_KEY, null);
  return moving;
}
