import {
  groupOf,
  isInScope,
  rowKindOf,
  type MapLevels,
  type MapScope,
  type PlacedSeller,
} from './seller-map-places';

/** A percentage of a handful of sellers says nothing: below this many approved it is null. */
export const MIN_APPROVED_FOR_RATE = 10;

/** The sellers of one group, each in exactly one status. */
export interface SellerCounts {
  readonly approved: number;
  /** Null: it cannot be told which approved sellers sell (no key, no order ever, a failed read). */
  readonly selling: number | null;
  readonly notSelling: number | null;
  readonly waiting: number;
  readonly suspended: number;
  /** Paid orders in the period of the selling sellers; null as `selling`. */
  readonly orders: number | null;
  /** Selling of approved in basis points; null below {@link MIN_APPROVED_FOR_RATE} approved. */
  readonly sellingRateBp: number | null;
}

/** Paid orders by seller in the period; null when Selling cannot be told from Not selling. */
export type OrdersBySeller = ReadonlyMap<string, number> | null;

class Tally {
  readonly #standings: Record<PlacedSeller['standing'], number> = {
    approved: 0,
    waiting: 0,
    suspended: 0,
  };
  #selling = 0;
  #orders = 0;

  add({ sellerId, standing, selling }: PlacedSeller, orders: OrdersBySeller): void {
    this.#standings[standing] += 1;
    if (!selling || orders === null) return;
    this.#selling += 1;
    this.#orders += orders.get(sellerId) ?? 0;
  }

  counts(orders: OrdersBySeller): SellerCounts {
    const { approved, waiting, suspended } = this.#standings;
    const known = orders !== null;
    return {
      approved,
      selling: known ? this.#selling : null,
      notSelling: known ? approved - this.#selling : null,
      waiting,
      suspended,
      orders: known ? this.#orders : null,
      sellingRateBp:
        known && approved >= MIN_APPROVED_FOR_RATE
          ? Math.round((this.#selling * 10_000) / approved)
          : null,
    };
  }
}

export interface ScopeTotals {
  readonly total: SellerCounts;
  /** By group code (`groupOf`); a code without an entry has nobody: `none`. */
  readonly groups: ReadonlyMap<string, SellerCounts>;
  readonly none: SellerCounts;
  /**
   * Sellers of the scope without a circle, whatever group holds them: the notice under the map. Not
   * a term of the sum.
   */
  readonly withoutCircle: number;
  /** Postcodes with a shape that have at least one seller. */
  readonly postcodesWithSeller: number;
}

/** The counts of a scope and its groups, of the sellers that pass the filter. */
export function countScope(
  sellers: readonly PlacedSeller[],
  scope: MapScope,
  levels: MapLevels,
  orders: OrdersBySeller,
): ScopeTotals {
  const kind = rowKindOf(scope, levels);
  const total = new Tally();
  const groups = new Map<string, Tally>();
  const postcodes = new Set<string>();
  let withoutCircle = 0;
  for (const seller of sellers) {
    if (!seller.counted || !isInScope(seller, scope)) continue;
    total.add(seller, orders);
    tallyOf(groups, groupOf(seller, kind)).add(seller, orders);
    if (seller.hasShape && seller.postcode !== null) postcodes.add(seller.postcode);
    else withoutCircle += 1;
  }
  return {
    total: total.counts(orders),
    groups: countsOf(groups, orders),
    none: new Tally().counts(orders),
    withoutCircle,
    postcodesWithSeller: postcodes.size,
  };
}

/**
 * The counts per postcode of a scope: of an area, all that have a shape; of a level above, only those
 * outside every area, which have no circle of their own otherwise.
 */
export function countPostcodes(
  sellers: readonly PlacedSeller[],
  scope: MapScope,
  orders: OrdersBySeller,
): ReadonlyMap<string, SellerCounts> {
  const postcodes = new Map<string, Tally>();
  for (const seller of sellers) {
    if (!isInScope(seller, scope) || !seller.hasShape || seller.postcode === null) continue;
    if (scope.area === null && seller.area !== null) continue;
    // Listed even when the filter leaves nobody: its money, which no filter changes, has a place.
    const tally = tallyOf(postcodes, seller.postcode);
    if (seller.counted) tally.add(seller, orders);
  }
  return countsOf(postcodes, orders);
}

function tallyOf(tallies: Map<string, Tally>, code: string): Tally {
  const known = tallies.get(code);
  if (known !== undefined) return known;
  const tally = new Tally();
  tallies.set(code, tally);
  return tally;
}

const countsOf = (
  tallies: ReadonlyMap<string, Tally>,
  orders: OrdersBySeller,
): ReadonlyMap<string, SellerCounts> =>
  new Map([...tallies].map(([code, tally]) => [code, tally.counts(orders)]));
