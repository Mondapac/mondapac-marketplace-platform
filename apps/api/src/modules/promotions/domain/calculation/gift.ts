import { distribute, floorShare } from './allocation';
import type { AppliedGift, CalculationPromotion, CartLine, GiftTerms } from './types';

// Gift with purchase (marketing plan PR 2.3): "spend A$50 at this store, get one pack of dates free".
// The buyer puts the gift in the cart like any other product and the promotion takes its price off.
// The engine calls this as the first step of a cart layer; the hint of a gift that is not in the cart
// yet (gift-offers.ts) runs the engine again, so nothing else decides about a gift.
//
// - The gift units are the cheapest eligible units of the gift's product in the gift's store. A unit
//   whose list price is above the terms' highest price is not the gift.
// - The spend is what the goods that count cost after the earlier discounts, without the gift units:
//   the most units that still leave the minimum met are given.
// - All or nothing: the units chosen are free, or there is no gift.
// - The amount is spread by value over the goods that earned the gift and the gift itself, as a
//   bundle's is. A line that is paid with nothing could not be refunded; that every line keeps
//   something rests on a Market's line cap below 100 %.

/** The store of a gift: the owner's, or the one store a platform gift names. */
export const giftSellerOf = (
  promotion: Pick<CalculationPromotion, 'sellerId' | 'sellerIds'>,
): string | null => promotion.sellerId ?? promotion.sellerIds?.[0] ?? null;

/** Whether a unit of the line may be the gift, by its store, its product and its list price. */
export const isGiftUnit = (line: CartLine, terms: GiftTerms, sellerId: string): boolean =>
  line.sellerId === sellerId &&
  line.productId === terms.productId &&
  line.unitPrice <= terms.maxUnitPrice;

/** The cart as the gift step finds it. */
export interface GiftCart {
  readonly lines: readonly CartLine[];
  /** What is left to pay of the line after the earlier discounts. */
  remaining(line: CartLine): bigint;
  /** What the line's own discount cap still allows. */
  capLeft(line: CartLine): bigint;
  /** The line's goods without gift units, before the gifts already given were spread over it. */
  spend(line: CartLine): bigint;
  /** Whether the line may hold a gift: it is in no multi-unit offer and holds no gift yet. */
  free(line: CartLine): boolean;
  /** Whether the line counts toward the promotion's spend. */
  counts(line: CartLine): boolean;
  /** The most the promotion may give in this order; null for no limit. */
  readonly limit: bigint | null;
}

export interface GiftResult {
  readonly gift: AppliedGift;
  /** The discount per line. */
  readonly amounts: ReadonlyMap<string, bigint>;
}

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** What the gift gives in this cart, or null when it gives nothing. */
export function giftOf(promotion: CalculationPromotion, cart: GiftCart): GiftResult | null {
  const terms = promotion.gift ?? null;
  const sellerId = giftSellerOf(promotion);
  if (terms === null || sellerId === null) return null;
  const candidates = cart.lines
    .filter(
      (line) => isGiftUnit(line, terms, sellerId) && cart.free(line) && cart.remaining(line) > 0n,
    )
    .sort((a, b) =>
      a.unitPrice === b.unitPrice ? compareText(a.id, b.id) : a.unitPrice < b.unitPrice ? -1 : 1,
    );
  const inCart = candidates.reduce((sum, line) => sum + line.quantity, 0);
  for (let units = Math.min(terms.quantity, inCart); units > 0; units -= 1) {
    const taken = takeUnits(candidates, units, cart);
    const spend = cart.lines
      .filter((line) => line.sellerId === sellerId && cart.counts(line))
      .reduce((sum, line) => sum + cart.spend(line) - (taken.get(line.id)?.spend ?? 0n), 0n);
    if (spend < (promotion.minSpend ?? 0n)) continue;
    return spread(promotion, terms, sellerId, cart, taken, units, spend);
  }
  return null;
}

interface TakenUnits {
  readonly units: number;
  /** What is left to pay for them: what the gift takes off. */
  readonly value: bigint;
  /** Their part of what the line counts as spend: more than `value` once another gift was spread over it. */
  readonly spend: bigint;
}
type Taken = ReadonlyMap<string, TakenUnits>;

/** The first `count` units of the lines, with what they cost and what they count as spend. */
function takeUnits(lines: readonly CartLine[], count: number, cart: GiftCart): Taken {
  const taken = new Map<string, TakenUnits>();
  let left = count;
  for (const line of lines) {
    if (left === 0) break;
    const units = Math.min(line.quantity, left);
    // The paid units keep the floor of their share, so the gift units are free to the last cent.
    const ofUnits = (whole: bigint) =>
      whole - (whole * BigInt(line.quantity - units)) / BigInt(line.quantity);
    taken.set(line.id, {
      units,
      value: ofUnits(cart.remaining(line)),
      spend: ofUnits(cart.spend(line)),
    });
    left -= units;
  }
  return taken;
}

function spread(
  promotion: CalculationPromotion,
  terms: GiftTerms,
  sellerId: string,
  cart: GiftCart,
  taken: Taken,
  units: number,
  spend: bigint,
): GiftResult | null {
  const amount = [...taken.values()].reduce((sum, { value }) => sum + value, 0n);
  if (amount <= 0n) return null;
  if (
    promotion.maxShareBps !== null &&
    amount > floorShare(spend + amount, promotion.maxShareBps)
  ) {
    return null;
  }
  if (cart.limit !== null && amount > cart.limit) return null;
  const items = cart.lines
    .filter((line) => line.sellerId === sellerId && (cart.counts(line) || taken.has(line.id)))
    .map((line) => {
      // A gift line that does not count toward the spend carries its gift units only.
      const weight = cart.counts(line) ? cart.remaining(line) : taken.get(line.id)!.value;
      const capLeft = cart.capLeft(line);
      return { id: line.id, weight, cap: weight < capLeft ? weight : capLeft };
    });
  if (items.reduce((sum, { cap }) => sum + (cap > 0n ? cap : 0n), 0n) < amount) return null;
  return {
    amounts: distribute(amount, items),
    gift: {
      promotionId: promotion.id,
      sellerId,
      productId: terms.productId,
      units,
      amount,
      spend,
      lines: [...taken].map(([lineId, { units: count, spend: counted }]) => ({
        lineId,
        units: count,
        value: counted,
      })),
    },
  };
}
