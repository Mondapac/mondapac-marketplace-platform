import type { CallContext, Money, Temporal } from '@mondapac/shared-kernel';
import {
  saleKeyOf,
  type PackDate,
  type SalePrices,
  type SaleUnitRef,
  type UnitSale,
} from './ports/sale-prices';
import type { WasPriceCheck, WasPriceUnit } from './ports/was-price-check';

// The sale a list or a page shows beside the price of pricing (marketing plan PR 2.5). The sale
// price is promotions' answer and the struck-through price is promotions' was-price rule; here they
// are only read together, for a whole list at once, and neither ever fails the list.

/**
 * How many was-price checks run at once. Each is two short read-only units (promotions' Market
 * switch and pricing's days at price), so a full shelf never takes the whole pool (Hassan M1, was
 * price). A batched read is FE-20261125-specials-was-price-batch-read.
 */
export const WAS_PRICE_CONCURRENCY = 4;
/** How long a list waits for its sale prices, and then for its was prices. */
export const SALE_DEADLINE_MS = 1500;

/** The sale of one card: the lowest price of its units now, which is a sale price. */
export interface CardSale {
  readonly from: Money;
  /** Whether the units differ in what they cost now ("From"). */
  readonly varies: boolean;
  /** The price before the sale, only when the Market's was-price rule lets it be struck through. */
  readonly was: Money | null;
  /** When the sale ends; null when it has no end. */
  readonly endsAt: Temporal.Instant | null;
  /** The use-by or best-before date of the units at this price; null for ordinary stock. */
  readonly packDate: PackDate | null;
}

interface SaleSources {
  readonly sales: SalePrices;
  readonly wasPrice: WasPriceCheck;
}

/** Waits for a read at most {@link SALE_DEADLINE_MS}; a throw or the deadline is `late`. */
async function inTime<T>(read: Promise<T>, late: T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(late), SALE_DEADLINE_MS);
  });
  try {
    return await Promise.race([read, deadline]);
  } catch {
    return late;
  } finally {
    clearTimeout(timer);
  }
}

/** The sales of these units; none when they cannot be had in time. */
export function salesOf(
  source: SalePrices,
  context: CallContext,
  units: readonly SaleUnitRef[],
): Promise<ReadonlyMap<string, UnitSale>> {
  return units.length === 0
    ? Promise.resolve(new Map())
    : inTime(source.of(context, units), new Map());
}

/** A unit and the earlier price somebody would like to strike through; null asks nothing. */
export interface WasAsk extends WasPriceUnit {
  readonly price: Money;
}

/**
 * For each ask the price when the was-price rule allows it, else null, in the same order. What is
 * not answered in time is null: an unproven reference price is never shown.
 */
export async function allowedWasPrices(
  check: WasPriceCheck,
  context: CallContext,
  asks: readonly (WasAsk | null)[],
): Promise<readonly (Money | null)[]> {
  const out: (Money | null)[] = asks.map(() => null);
  const open = asks.flatMap((ask, index) => (ask === null ? [] : [{ ask, index }]));
  if (open.length === 0) return out;
  const state = { late: false };
  const work = async () => {
    for (let at = 0; at < open.length && !state.late; at += WAS_PRICE_CONCURRENCY) {
      await Promise.all(
        open.slice(at, at + WAS_PRICE_CONCURRENCY).map(async ({ ask, index }) => {
          const { offerId, variantId, sellerId, productId, price } = ask;
          const allowed = await check
            .eligible(context, { offerId, variantId, sellerId, productId }, price)
            .catch(() => false);
          if (allowed && !state.late) out[index] = ask.price;
        }),
      );
    }
  };
  await inTime(work(), undefined);
  state.late = true;
  return out;
}

/** The unit a card's sale price is on, and the sale; null when its lowest price is no sale. */
export function lowestSaleOf(
  units: readonly SaleUnitRef[],
  sales: ReadonlyMap<string, UnitSale>,
): { readonly sale: Omit<CardSale, 'was'>; readonly was: WasAsk | null } | null {
  const [first] = units;
  if (first === undefined) return null;
  const now = units.map((unit) => ({ unit, sale: sales.get(saleKeyOf(unit)) }));
  const cost = ({ unit, sale }: (typeof now)[number]) => sale?.price.amount ?? unit.price.amount;
  const lowest = now.reduce((low, entry) => (cost(entry) < cost(low) ? entry : low));
  if (lowest.sale === undefined) return null;
  const { unit, sale } = lowest;
  // "From $8, was $10" is right only when $10 was the lowest price before the sale.
  const wasLowest = units.every((other) => other.price.amount >= unit.price.amount);
  return {
    sale: {
      from: sale.price,
      varies: now.some((entry) => cost(entry) !== sale.price.amount),
      endsAt: sale.endsAt,
      packDate: sale.packDate,
    },
    was: wasLowest ? unit : null,
  };
}

/** The sale of each card of a list, by the units it is priced from, in the same order. */
export async function cardSalesOf(
  sources: SaleSources,
  context: CallContext,
  cards: readonly (readonly SaleUnitRef[])[],
): Promise<readonly (CardSale | null)[]> {
  const sales = await salesOf(sources.sales, context, cards.flat());
  if (sales.size === 0) return cards.map(() => null);
  const found = cards.map((units) => lowestSaleOf(units, sales));
  const was = await allowedWasPrices(
    sources.wasPrice,
    context,
    found.map((entry) => entry?.was ?? null),
  );
  return found.map((entry, index) =>
    entry === null ? null : { ...entry.sale, was: was[index] ?? null },
  );
}
