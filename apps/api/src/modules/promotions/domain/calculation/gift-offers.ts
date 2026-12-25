import type { Result } from '@mondapac/shared-kernel';
import { giftSellerOf, isGiftUnit } from './gift';
import type {
  CalculationError,
  CalculationInput,
  CalculationOutput,
  CalculationPromotion,
  CartLine,
} from './types';

// What a buyer is told about the gifts of the stores in the cart: which one is given, which one is
// earned and only has to be added, and how much more to spend for one. "Earned" is never worked out
// here: the calculation is run again with the gift in the cart at the highest price it may have,
// and the gift is earned when that run gives it. Whether it is in stock is not known here.

export type GiftState = 'given' | 'earned' | 'spend-more';

export interface GiftOffer {
  readonly sellerId: string;
  readonly productId: string;
  readonly state: GiftState;
  /** The free units: those given, or those there are to add. */
  readonly units: number;
  /** `spend-more`: what is still to add to the goods that count; null otherwise. */
  readonly remaining: bigint | null;
}

/** The most gifts that are worked out for one cart; the calculation runs up to twice for each. */
const MAX_GIFTS = 20;
/** The id of the line that stands for the gift; a cart that uses it itself gets no hint. */
const EXTRA_LINE = '~gift';

type Calculate = (input: CalculationInput) => Result<CalculationOutput, CalculationError>;

/** At most one gift per store: the one given, else the dearest earned, else the nearest. */
export function giftOffersOf(
  input: CalculationInput,
  priced: Pick<CalculationOutput, 'gifts'>,
  calculate: Calculate,
): GiftOffer[] {
  const offers = new Map<string, { offer: GiftOffer; value: bigint }>();
  for (const gift of priced.gifts) {
    const { sellerId, productId, units, amount } = gift;
    const known = offers.get(sellerId);
    if (known !== undefined && known.value >= amount) continue;
    offers.set(sellerId, {
      offer: { sellerId, productId, state: 'given', units, remaining: null },
      value: amount,
    });
  }
  const sellers = new Set(input.lines.map((line) => line.sellerId));
  const others = input.promotions
    .filter((promotion) => promotion.gift != null)
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .slice(0, MAX_GIFTS);
  for (const promotion of others) {
    const sellerId = giftSellerOf(promotion);
    if (sellerId === null || !sellers.has(sellerId)) continue;
    const known = offers.get(sellerId);
    if (known?.offer.state === 'given') continue;
    const found = lookAhead(input, promotion, sellerId, calculate);
    if (found !== null && (known === undefined || isBetter(found, known))) {
      offers.set(sellerId, found);
    }
  }
  return [...offers.values()]
    .map(({ offer }) => offer)
    .sort((a, b) => (a.sellerId < b.sellerId ? -1 : 1));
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
  calculate: Calculate,
): Found | null {
  const terms = promotion.gift!;
  const { productId, quantity } = terms;
  const given = (run: CalculationInput) => {
    const output = calculate(run);
    if (!output.ok) return null;
    return output.value.gifts.find((gift) => gift.promotionId === promotion.id) ?? null;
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
  const added = given({ ...input, lines: [...input.lines, extra] });
  if (added !== null) {
    return {
      offer: { sellerId, productId, state: 'earned', units: added.units, remaining: null },
      value: added.amount,
    };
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
    offer: { sellerId, productId, state: 'spend-more', units: quantity, remaining },
    value: near.amount,
  };
}
