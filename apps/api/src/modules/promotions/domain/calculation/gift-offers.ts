import type { Result } from '@mondapac/shared-kernel';
import { giftSellerOf, isGiftUnit } from './gift';
import type {
  CalculationError,
  CalculationInput,
  CalculationOutput,
  CalculationPromotion,
  CartLine,
  GiftTerms,
} from './types';

// What a buyer is told about the gifts of the stores in the cart: which one is given, which one is
// earned and only has to be added, and how much more to spend for one. "Earned" is never worked out
// here: the calculation is run again with the gift in the cart at the highest price it may have,
// and the gift is earned when that run gives every unit that was added and keeps every other
// discount, so that the buyer pays no more. Whether it is in stock is not known here.

export type GiftState = 'given' | 'earned' | 'spend-more';

export interface GiftOffer {
  readonly sellerId: string;
  readonly productId: string;
  readonly state: GiftState;
  /** The free units: those given, or those there are to add. */
  readonly units: number;
  /** `spend-more`: what is still to add to the goods that count; null otherwise. */
  readonly remaining: bigint | null;
  /** The highest price of one unit: a dearer size of the product is not free. */
  readonly maxUnitPrice: bigint;
  /** Only some goods of the store count toward the minimum. */
  readonly selectedGoods: boolean;
}

/** The most gifts that are worked out for one cart: the calculation runs a few times for each. */
const MAX_GIFTS = 20;
/** The id of the line that stands for the gift; a cart that uses it itself gets no hint. */
const EXTRA_LINE = '~gift';

/** The cart as it is priced now. */
type Priced = Pick<CalculationOutput, 'gifts' | 'applied' | 'totals'>;
type Calculate = (input: CalculationInput) => Result<CalculationOutput, CalculationError>;

/** At most one gift per store: the one given, else the dearest earned, else the nearest. */
export function giftOffersOf(
  input: CalculationInput,
  priced: Priced,
  calculate: Calculate,
): GiftOffer[] {
  const offers = new Map<string, { offer: GiftOffer; value: bigint }>();
  for (const gift of priced.gifts) {
    const { sellerId, productId, units, amount } = gift;
    const known = offers.get(sellerId);
    const promotion = input.promotions.find(({ id }) => id === gift.promotionId);
    if (promotion?.gift == null || (known !== undefined && known.value >= amount)) continue;
    offers.set(sellerId, {
      offer: {
        ...termsOf(promotion, promotion.gift),
        sellerId,
        productId,
        state: 'given',
        units,
        remaining: null,
      },
      value: amount,
    });
  }
  const sellers = new Set(input.lines.map((line) => line.sellerId));
  for (const { promotion, sellerId } of candidatesOf(input.promotions, sellers)) {
    const known = offers.get(sellerId);
    if (known?.offer.state === 'given') continue;
    const found = lookAhead(input, promotion, sellerId, priced, calculate);
    if (found !== null && (known === undefined || isBetter(found, known))) {
      offers.set(sellerId, found);
    }
  }
  return [...offers.values()]
    .map(({ offer }) => offer)
    .sort((a, b) => (a.sellerId < b.sellerId ? -1 : 1));
}

const termsOf = (promotion: CalculationPromotion, terms: GiftTerms) => ({
  maxUnitPrice: terms.maxUnitPrice,
  selectedGoods: promotion.productIds !== null,
});

/**
 * The gifts of the stores in the cart, the lowest minimum of each store first: when there are more
 * than are worked out, every store has its turn before one store has a second.
 */
function candidatesOf(
  promotions: readonly CalculationPromotion[],
  sellers: ReadonlySet<string>,
): { readonly promotion: CalculationPromotion; readonly sellerId: string }[] {
  const minimum = (promotion: CalculationPromotion) => promotion.minSpend ?? 0n;
  const turns = new Map<string, number>();
  return promotions
    .flatMap((promotion) => {
      const sellerId = promotion.gift == null ? null : giftSellerOf(promotion);
      return sellerId === null || !sellers.has(sellerId) ? [] : [{ promotion, sellerId }];
    })
    .sort(({ promotion: a }, { promotion: b }) =>
      minimum(a) === minimum(b) ? (a.id < b.id ? -1 : 1) : minimum(a) < minimum(b) ? -1 : 1,
    )
    .map((candidate) => {
      const turn = turns.get(candidate.sellerId) ?? 0;
      turns.set(candidate.sellerId, turn + 1);
      return { ...candidate, turn };
    })
    .sort((a, b) => a.turn - b.turn)
    .slice(0, MAX_GIFTS);
}

type Found = { readonly offer: GiftOffer; readonly value: bigint };

function isBetter(a: Found, b: Found): boolean {
  if (a.offer.state !== b.offer.state) return a.offer.state === 'earned';
  if (a.offer.state === 'earned') return a.value > b.value;
  return (a.offer.remaining ?? 0n) < (b.offer.remaining ?? 0n);
}

function lookAhead(
  input: CalculationInput,
  promotion: CalculationPromotion,
  sellerId: string,
  priced: Priced,
  calculate: Calculate,
): Found | null {
  const terms = promotion.gift!;
  const { productId, quantity } = terms;
  const base = { ...termsOf(promotion, terms), sellerId, productId };
  const given = (run: CalculationInput) => {
    const output = calculate(run);
    const gift = output.ok
      ? output.value.gifts.find(({ promotionId }) => promotionId === promotion.id)
      : undefined;
    return output.ok && gift !== undefined ? { ...gift, run: output.value } : null;
  };
  const there = input.lines.filter((line) => isGiftUnit(line, terms, sellerId));
  const extra: CartLine = {
    id: EXTRA_LINE,
    sellerId,
    productId,
    // As dear as the ones in the cart, so the units there stay what they are: goods that count.
    unitPrice:
      there.reduce<bigint | null>(
        (least, line) => (least === null || line.unitPrice < least ? line.unitPrice : least),
        null,
      ) ?? terms.maxUnitPrice,
    quantity,
  };
  // The most units that may be added and are all free: a unit that would only help to reach the
  // minimum would be paid. Fewer added never give more, so each run says how many to try next.
  for (let units = quantity; units > 0;) {
    const added = given({ ...input, lines: [...input.lines, { ...extra, quantity: units }] });
    if (added === null) break;
    if (added.units < units) {
      units = added.units;
      continue;
    }
    // A gift that takes the place of another discount, or a part of it, is not free.
    const kept = new Set(added.run.applied.map(({ promotionId }) => promotionId));
    if (priced.applied.some(({ promotionId }) => !kept.has(promotionId))) return null;
    if (added.run.totals.payable > priced.totals.payable) return null;
    return { offer: { ...base, state: 'earned', units, remaining: null }, value: added.amount };
  }
  if (promotion.minSpend === null) return null;
  // How far the goods are: one unit of the gift with no minimum. A share of so small a cart says
  // nothing about the cart that earns it, so those limits are left out of this run only.
  const near = given({
    ...input,
    lines: there.length > 0 ? input.lines : [...input.lines, { ...extra, quantity: 1 }],
    promotions: input.promotions.map((other) =>
      other.id === promotion.id
        ? { ...other, minSpend: null, maxShareBps: null, gift: { ...terms, quantity: 1 } }
        : other,
    ),
    rules: { ...input.rules, lineDiscountCapBps: 10000 },
  });
  if (near === null || near.spend >= promotion.minSpend) return null;
  const remaining = promotion.minSpend - near.spend;
  return {
    offer: { ...base, state: 'spend-more', units: quantity, remaining },
    value: near.amount,
  };
}
