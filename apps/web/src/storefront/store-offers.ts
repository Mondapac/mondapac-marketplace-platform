import { isTimeZone } from '../format/instant.ts';
import { isObject, moneyOf } from './home-source.ts';
import { textOf } from './checks.ts';
import type { Money } from './types.ts';

// A store's own offers that are no price of one product ("Buy 2, get 1 free"), as the
// `storeOffers` of `GET search/offers` gives them. An offer is never shown with fewer terms than
// the API gave it: one with a part that cannot be read is left out. Pure.

export const OFFER_KINDS = ['sale', 'cart', 'buy-get', 'multi-buy', 'bundle'] as const;

export interface StoreOfferLine {
  /** The store's slug and name. */
  readonly store: string;
  readonly storeName: string;
  readonly kind: (typeof OFFER_KINDS)[number];
  /** For `multi-buy` the price of a group; for the rest what is taken off. */
  readonly reward:
    | { readonly kind: 'percent'; readonly bps: number }
    | { readonly kind: 'fixed'; readonly amount: Money };
  readonly cap: Money | null;
  readonly minSpend: Money | null;
  readonly buyQty: number | null;
  readonly getQty: number | null;
  readonly groupQty: number | null;
  /** For a fixed reward: the largest share of the price it takes off (basis points). */
  readonly maxShareBps: number | null;
  /** Only a number of units is sold at it. */
  readonly limitedUnits: boolean;
  readonly usesPerCustomer: number | null;
  readonly timesPerOrder: number | null;
  readonly combinable: boolean;
  readonly endsAt: string | null;
  readonly timeZone: string;
  /** How many products it is for; 0: any product of the store. */
  readonly productCount: number;
  /** The first of them; all of them for a bundle, with how many of each a set needs. */
  readonly products: readonly {
    readonly id: string;
    readonly name: string;
    readonly quantity: number | null;
  }[];
}

const COUNTS = [
  'buyQty',
  'getQty',
  'groupQty',
  'maxShareBps',
  'usesPerCustomer',
  'timesPerOrder',
] as const;
/** The counts a kind cannot be told without. */
const NEEDED: Readonly<
  Partial<Record<StoreOfferLine['kind'], readonly (typeof COUNTS)[number][]>>
> = { 'buy-get': ['buyQty', 'getQty'], 'multi-buy': ['groupQty'] };

const isCount = (value: unknown, least: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= least && value <= 1_000_000;

function rewardOf(raw: unknown): StoreOfferLine['reward'] | undefined {
  if (!isObject(raw)) return undefined;
  if (raw.kind === 'percent')
    return isCount(raw.bps, 1) && raw.bps <= 10_000 ? { kind: 'percent', bps: raw.bps } : undefined;
  const amount = raw.kind === 'fixed' ? moneyOf(raw.amount) : undefined;
  return amount === undefined ? undefined : { kind: 'fixed', amount };
}

function productsOf(raw: unknown): StoreOfferLine['products'] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((row: unknown) => {
    if (!isObject(row) || typeof row.productId !== 'string') return [];
    const name = textOf(row.name, 300);
    const quantity = isCount(row.quantity, 1) ? row.quantity : null;
    return name === undefined ? [] : [{ id: row.productId, name, quantity }];
  });
}

function lineOf(raw: unknown, timeZone: string): StoreOfferLine | undefined {
  if (!isObject(raw)) return undefined;
  const kind = OFFER_KINDS.find((known) => known === raw.kind);
  const store = textOf(raw.store, 50);
  const storeName = textOf(raw.storeName, 200);
  const reward = rewardOf(raw.reward);
  if (kind === undefined || store === undefined || storeName === undefined || reward === undefined)
    return undefined;
  if (!/^[a-z0-9-]+$/u.test(store)) return undefined;
  if (kind === 'multi-buy' && reward.kind !== 'fixed') return undefined;
  const counts = {} as Record<(typeof COUNTS)[number], number | null>;
  for (const key of COUNTS) {
    const value = raw[key];
    if (value !== null && !isCount(value, 1)) return undefined;
    counts[key] = value;
  }
  if ((NEEDED[kind] ?? []).some((key) => counts[key] === null)) return undefined;
  const cap = raw.cap === null ? null : moneyOf(raw.cap);
  const minSpend = raw.minSpend === null ? null : moneyOf(raw.minSpend);
  if (cap === undefined || minSpend === undefined) return undefined;
  const { endsAt, combinable, limitedUnits, productCount } = raw;
  if (endsAt !== null && (typeof endsAt !== 'string' || Number.isNaN(Date.parse(endsAt))))
    return undefined;
  if (typeof combinable !== 'boolean' || typeof limitedUnits !== 'boolean') return undefined;
  if (!isCount(productCount, 0)) return undefined;
  const products = productsOf(raw.products);
  // For some products only, and none of them can be named: nothing true to say about the goods.
  if (productCount > 0 && products.length === 0) return undefined;
  // A set is told with every product in it and how many of each.
  if (
    kind === 'bundle' &&
    (products.length !== productCount || products.some(({ quantity }) => quantity === null))
  )
    return undefined;
  return {
    store,
    storeName,
    kind,
    reward,
    cap,
    minSpend,
    ...counts,
    combinable,
    limitedUnits,
    endsAt,
    timeZone,
    productCount,
    products,
  };
}

/** The offer lines of an answer; the ones that cannot be read in full are left out. */
export function storeOfferLinesOf(body: unknown): StoreOfferLine[] {
  if (!isObject(body) || !Array.isArray(body.storeOffers) || !isTimeZone(body.timeZone)) return [];
  const { timeZone } = body;
  return body.storeOffers.flatMap((raw: unknown) => {
    const line = lineOf(raw, timeZone);
    return line === undefined ? [] : [line];
  });
}
