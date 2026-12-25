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
// discount, so that the buyer pays no more. "Spend more" is said only when the same holds for the
// cart with that much more in it. Whether the gift is in stock is not known here.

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
/** The line, and the product, that stand for what the buyer still has to add. */
const MORE_LINE = '~more';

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
  const base = { ...termsOf(promotion, terms), sellerId, productId: terms.productId };
  const earned = earnedOf(input, promotion, sellerId, priced, calculate);
  if (earned === 'not-free') return null;
  if (earned !== null) {
    const { units, amount } = earned;
    return { offer: { ...base, state: 'earned', units, remaining: null }, value: amount };
  }
  if (promotion.minSpend === null) return null;
  const near = nearOf(input, promotion, sellerId, calculate);
  if (near === null || near.spend >= promotion.minSpend) return null;
  const remaining = promotion.minSpend - near.spend;
  if (!isFreeAfter(input, promotion, sellerId, remaining, near.spend, calculate)) return null;
  return {
    offer: { ...base, state: 'spend-more', units: terms.quantity, remaining },
    value: near.amount,
  };
}

/** The gift of this promotion in a run of the calculation, with the run; null when it gave none. */
function givenBy(input: CalculationInput, promotion: CalculationPromotion, calculate: Calculate) {
  const output = calculate(input);
  if (!output.ok) return null;
  const gift = output.value.gifts.find(({ promotionId }) => promotionId === promotion.id);
  return gift === undefined ? null : { ...gift, run: output.value };
}

const giftLinesOf = (input: CalculationInput, terms: GiftTerms, sellerId: string) =>
  input.lines.filter((line) => isGiftUnit(line, terms, sellerId));

/** The line that stands for units of the gift the buyer has yet to add. */
function extraLineOf(input: CalculationInput, terms: GiftTerms, sellerId: string): CartLine {
  return {
    id: EXTRA_LINE,
    sellerId,
    productId: terms.productId,
    // As dear as the ones in the cart, so the units there stay what they are: goods that count.
    unitPrice:
      giftLinesOf(input, terms, sellerId).reduce<bigint | null>(
        (least, line) => (least === null || line.unitPrice < least ? line.unitPrice : least),
        null,
      ) ?? terms.maxUnitPrice,
    quantity: terms.quantity,
  };
}

/** Whether a run keeps every discount of the other and asks the buyer to pay no more. */
const isNoDearer = (run: Priced, than: Priced): boolean => {
  const kept = new Set(run.applied.map(({ promotionId }) => promotionId));
  return (
    than.applied.every(({ promotionId }) => kept.has(promotionId)) &&
    run.totals.payable <= than.totals.payable
  );
};

/**
 * The units that may be added and are free. Null when the cart does not earn any; `not-free` when
 * it does, and the gift would take the place of another discount or of a part of it.
 */
function earnedOf(
  input: CalculationInput,
  promotion: CalculationPromotion,
  sellerId: string,
  priced: Priced,
  calculate: Calculate,
): { readonly units: number; readonly amount: bigint } | 'not-free' | null {
  const extra = extraLineOf(input, promotion.gift!, sellerId);
  // The most units that may be added and are all free: a unit that would only help to reach the
  // minimum would be paid. Fewer added never give more, so each run says how many to try next.
  for (let units = extra.quantity; units > 0;) {
    const lines = [...input.lines, { ...extra, quantity: units }];
    const added = givenBy({ ...input, lines }, promotion, calculate);
    if (added === null) return null;
    if (added.units < units) {
      units = added.units;
      continue;
    }
    return isNoDearer(added.run, priced) ? { units, amount: added.amount } : 'not-free';
  }
  return null;
}

/**
 * How far the goods are: one unit of the gift with no minimum. A share of so small a cart says
 * nothing about the cart that earns it, so those limits are left out of this run only.
 */
function nearOf(
  input: CalculationInput,
  promotion: CalculationPromotion,
  sellerId: string,
  calculate: Calculate,
) {
  const terms = promotion.gift!;
  const inCart = giftLinesOf(input, terms, sellerId).length > 0;
  const extra = extraLineOf(input, terms, sellerId);
  return givenBy(
    {
      ...input,
      lines: inCart ? input.lines : [...input.lines, { ...extra, quantity: 1 }],
      promotions: input.promotions.map((other) =>
        other.id === promotion.id
          ? { ...other, minSpend: null, maxShareBps: null, gift: { ...terms, quantity: 1 } }
          : other,
      ),
      rules: { ...input.rules, lineDiscountCapBps: 10000 },
    },
    promotion,
    calculate,
  );
}

/**
 * Whether the gift is free once the buyer has added what is missing: the cart is calculated with
 * goods of that worth in it, under every limit. The commission is that of the cart as it is, because
 * what the added goods will earn is not known: a limit that follows it can still move a little.
 */
function isFreeAfter(
  input: CalculationInput,
  promotion: CalculationPromotion,
  sellerId: string,
  remaining: bigint,
  spend: bigint,
  calculate: Calculate,
): boolean {
  const listed = promotion.productIds;
  const productId =
    listed === null
      ? MORE_LINE
      : (input.lines.find((line) => line.sellerId === sellerId && listed.includes(line.productId))
          ?.productId ?? listed[0]);
  if (productId === undefined) return false;
  const withMore = (unitPrice: bigint): CalculationInput => ({
    ...input,
    lines: [...input.lines, { id: MORE_LINE, sellerId, productId, unitPrice, quantity: 1 }],
  });
  // A sale on the goods that are added makes them count for less than their price. One less for the
  // rounding of that discount, so the goods never end one minor unit short of the minimum.
  const counted =
    (nearOf(withMore(remaining), promotion, sellerId, calculate)?.spend ?? 0n) - spend;
  if (counted <= 0n) return false;
  const rate = counted > 1n ? counted - 1n : 1n;
  const price = counted >= remaining ? remaining : (remaining * remaining + rate - 1n) / rate;
  const more = withMore(price);
  const now = calculate(more);
  if (!now.ok) return false;
  const gift = now.value.gifts.find(({ promotionId }) => promotionId === promotion.id);
  if (gift === undefined) {
    const earned = earnedOf(more, promotion, sellerId, now.value, calculate);
    return earned !== null && earned !== 'not-free';
  }
  // The gift is in the cart already: it is free when the cart costs no more than without
  // its free units and without this offer, which would else give the next unit in the cart.
  const free = new Map(gift.lines.map(({ lineId, units }) => [lineId, units]));
  const lines = more.lines.flatMap((line) => {
    const quantity = line.quantity - (free.get(line.id) ?? 0);
    return quantity > 0 ? [{ ...line, quantity }] : [];
  });
  const promotions = more.promotions.filter(({ id }) => id !== promotion.id);
  const without = calculate({ ...more, lines, promotions });
  return without.ok && isNoDearer(now.value, without.value);
}
