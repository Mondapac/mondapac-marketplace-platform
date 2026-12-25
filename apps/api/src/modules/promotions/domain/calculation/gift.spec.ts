import { calculateDiscounts } from './engine';
import { giftOffersOf } from './gift-offers';
import type {
  CalculationInput,
  CalculationOutput,
  CalculationPromotion,
  CartLine,
  GiftTerms,
} from './types';

// Gift with purchase (marketing plan PR 2.3) on two Market shapes: AU (AUD, 80 % line cap) and ZZ
// (JPY, 60 % line cap).

const MARKETS = [
  { code: 'AU', currency: 'AUD', lineCapBps: 8000 },
  { code: 'ZZ', currency: 'JPY', lineCapBps: 6000 },
] as const;

const promo = (over: Partial<CalculationPromotion> & { id: string }): CalculationPromotion => ({
  type: 'CART_DISCOUNT',
  layer: 'SELLER_CART',
  platformShareBps: 0,
  sellerId: 's1',
  combinable: true,
  code: null,
  specialCampaign: false,
  reward: { kind: 'PERCENT', bps: 1000 },
  maxShareBps: null,
  capAmount: null,
  maxPerOrder: null,
  budgetRemaining: null,
  minSpend: null,
  productIds: null,
  sellerIds: null,
  zones: null,
  firstOrderOnly: false,
  ...over,
});

/** "Spend 50.00 at s1, get one `dates` of at most 10.00 free." */
const gift = (
  over: Partial<CalculationPromotion> = {},
  terms: Partial<GiftTerms> = {},
): CalculationPromotion =>
  promo({
    id: 'gift',
    type: 'GIFT_WITH_PURCHASE',
    reward: { kind: 'FIXED', amount: 1000n },
    maxShareBps: 7000,
    minSpend: 5000n,
    gift: { productId: 'dates', quantity: 1, maxUnitPrice: 1000n, ...terms },
    ...over,
  });

const platformGift = (over: Partial<CalculationPromotion> = {}): CalculationPromotion =>
  gift({
    id: 'platform-gift',
    layer: 'PLATFORM_CART',
    platformShareBps: 10000,
    sellerId: null,
    sellerIds: ['s1'],
    maxShareBps: null,
    ...over,
  });

const line = (
  id: string,
  productId: string,
  unitPrice: bigint,
  quantity = 1,
  sellerId = 's1',
): CartLine => ({ id, sellerId, productId, unitPrice, quantity });

const RICE = line('rice', 'rice', 5000n);
const DATES = line('dates', 'dates', 1000n);

describe.each(MARKETS)('gift with purchase in market $code', (market) => {
  const inputOf = (over: Partial<CalculationInput>): CalculationInput => ({
    currency: market.currency,
    lines: [RICE, DATES],
    shipping: [],
    promotions: [gift()],
    code: null,
    isFirstOrder: false,
    orderCommission: 0n,
    rules: { lineDiscountCapBps: market.lineCapBps },
    ...over,
  });
  const run = (over: Partial<CalculationInput>): CalculationOutput => {
    const result = calculateDiscounts(inputOf(over));
    if (!result.ok) throw new Error(`calculation failed: ${result.error.path}`);
    return result.value;
  };
  const netOf = (out: CalculationOutput) =>
    Object.fromEntries(out.lines.map((result) => [result.lineId, result.net]));
  const offers = (over: Partial<CalculationInput>) =>
    giftOffersOf(inputOf(over), run(over), calculateDiscounts);

  it('takes the price of the gift off and spreads it over the goods that earned it', () => {
    const out = run({});
    expect(out.totals.goodsNet).toBe(5000n);
    // 1000 over 5000 + 1000; the remainder goes to the largest line.
    expect(netOf(out)).toEqual({ rice: 4166n, dates: 834n });
    expect(out.totals.sellerShare).toBe(1000n);
    expect(out.totals.platformShare).toBe(0n);
    expect(out.gifts).toEqual([
      {
        promotionId: 'gift',
        sellerId: 's1',
        productId: 'dates',
        units: 1,
        amount: 1000n,
        spend: 5000n,
        lines: [{ lineId: 'dates', units: 1, value: 1000n }],
      },
    ]);
  });

  it('counts the spend without the gift, one unit short gives nothing', () => {
    expect(run({ lines: [line('rice', 'rice', 4999n), DATES] }).gifts).toEqual([]);
    expect(run({ lines: [line('rice', 'rice', 4999n), DATES] }).totals.goodsDiscount).toBe(0n);
  });

  it('gives nothing when the gift is not in the cart', () => {
    expect(run({ lines: [RICE] }).totals.goodsDiscount).toBe(0n);
  });

  it('counts the paid units of the gift product and gives no more than the terms say', () => {
    const out = run({ lines: [line('dates', 'dates', 1000n, 7)] });
    expect(out.gifts[0]).toMatchObject({ units: 1, spend: 6000n, amount: 1000n });
    expect(out.totals.goodsNet).toBe(6000n);
    expect(run({ lines: [line('dates', 'dates', 1000n, 5)] }).gifts).toEqual([]);
  });

  it('gives the most units that leave the minimum met', () => {
    const promotions = [gift({}, { quantity: 3 })];
    // 7 units: 3 free would leave 40.00, 2 free leave 50.00.
    const out = run({ lines: [line('dates', 'dates', 1000n, 7)], promotions });
    expect(out.gifts[0]).toMatchObject({ units: 2, spend: 5000n, amount: 2000n });
  });

  it('gives the units that are there when fewer than the terms allow are in the cart', () => {
    const out = run({ promotions: [gift({}, { quantity: 3 })] });
    expect(out.gifts[0]).toMatchObject({ units: 1, amount: 1000n });
  });

  it('takes the cheapest units, and never one dearer than the terms', () => {
    const out = run({
      lines: [RICE, line('big', 'dates', 900n), line('small', 'dates', 600n)],
    });
    expect(out.gifts[0]!.lines).toEqual([{ lineId: 'small', units: 1, value: 600n }]);
    expect(run({ lines: [RICE, line('dates', 'dates', 1001n)] }).gifts).toEqual([]);
  });

  it('is of the same store: neither another store’s goods nor its product count', () => {
    expect(run({ lines: [line('rice', 'rice', 5000n, 1, 's2'), DATES] }).gifts).toEqual([]);
    expect(run({ lines: [RICE, line('dates', 'dates', 1000n, 1, 's2')] }).gifts).toEqual([]);
  });

  it('counts only the goods it names; a gift outside them is still the gift', () => {
    const promotions = [gift({ productIds: ['rice'] })];
    const lines = [RICE, line('tea', 'tea', 3000n), DATES];
    const out = run({ lines, promotions });
    expect(out.totals.goodsDiscount).toBe(1000n);
    expect(netOf(out).tea).toBe(3000n);
    expect(out.gifts[0]!.spend).toBe(5000n);
    expect(
      run({ lines: [line('rice', 'rice', 4000n), line('tea', 'tea', 3000n), DATES], promotions })
        .gifts,
    ).toEqual([]);
  });

  it('takes the price after a sale, and reads the spend after it', () => {
    const sale = promo({ id: 'sale', type: 'SELLER_SALE', layer: 'ITEM', productIds: ['dates'] });
    const out = run({ promotions: [gift(), sale] });
    expect(out.gifts[0]).toMatchObject({ amount: 900n, spend: 5000n });
    expect(out.totals.goodsNet).toBe(5000n);
    const all = promo({ id: 'sale', type: 'SELLER_SALE', layer: 'ITEM' });
    expect(run({ promotions: [gift(), all] }).gifts).toEqual([]);
  });

  it('is never a unit of a buy X get Y that applied', () => {
    const buyXGetY = promo({
      id: 'b2g1',
      type: 'BUY_X_GET_Y',
      layer: 'ITEM',
      reward: { kind: 'PERCENT', bps: 5000 },
      productIds: ['dates'],
      buyXGetY: { buyQty: 2, getQty: 1, maxRepeats: null },
    });
    const lines = [RICE, line('dates', 'dates', 1000n, 3)];
    const out = run({ lines, promotions: [gift(), buyXGetY] });
    expect(out.applied.map(({ promotionId }) => promotionId)).toEqual(['b2g1']);
    // Two units are no group: the offer did not apply and the gift is free.
    const two = [RICE, line('dates', 'dates', 1000n, 2)];
    expect(run({ lines: two, promotions: [gift(), buyXGetY] }).gifts).toHaveLength(1);
  });

  it.each([
    ['the budget', { budgetRemaining: 999n }],
    ['the seller maximum', { maxShareBps: 1600 }],
  ])('gives the whole gift or nothing when %s does not cover it', (_, over) => {
    expect(run({ promotions: [gift(over)] }).totals.goodsDiscount).toBe(0n);
  });

  it('gives nothing when the line caps leave no room for the whole gift', () => {
    const lines = [line('rice', 'rice', 100n), DATES];
    const promotions = [gift({ minSpend: 1n, maxShareBps: null })];
    expect(run({ lines, promotions }).totals.goodsDiscount).toBe(0n);
  });

  it('keeps another offer’s minimum reachable, and never helps to reach it', () => {
    const riceOffer = promo({
      id: 'rice-offer',
      reward: { kind: 'FIXED', amount: 500n },
      productIds: ['rice'],
      minSpend: 5000n,
    });
    const both = run({ promotions: [gift(), riceOffer] });
    expect(both.totals.goodsDiscount).toBe(1500n);
    const tooHigh = { ...riceOffer, productIds: null, minSpend: 5001n };
    expect(run({ promotions: [gift(), tooHigh] }).totals.goodsDiscount).toBe(1000n);
    const tiered = promo({
      id: 'tiers',
      tiers: [
        { threshold: 3000n, reward: { kind: 'FIXED', amount: 100n } },
        { threshold: 5000n, reward: { kind: 'FIXED', amount: 500n } },
        { threshold: 5500n, reward: { kind: 'FIXED', amount: 900n } },
      ],
    });
    expect(run({ promotions: [gift(), tiered] }).totals.goodsDiscount).toBe(1500n);
  });

  it('gives one gift per store, the one worth most', () => {
    const tea = gift({ id: 'a-tea' }, { productId: 'tea' });
    const lines = [RICE, DATES, line('tea', 'tea', 700n)];
    const out = run({ lines, promotions: [tea, gift()] });
    expect(out.gifts.map(({ promotionId }) => promotionId)).toEqual(['gift']);
    // A dearer gift that is not covered does not hide the other one.
    const blocked = run({ lines, promotions: [tea, gift({ budgetRemaining: 1n })] });
    expect(blocked.gifts.map(({ promotionId }) => promotionId)).toEqual(['a-tea']);
  });

  it('is used alone when it is not combinable, if that is the better deal', () => {
    const offer = promo({ id: 'offer', reward: { kind: 'FIXED', amount: 1100n } });
    const alone = gift({ combinable: false });
    expect(run({ promotions: [alone, offer] }).applied[0]!.promotionId).toBe('offer');
    const small = promo({ id: 'offer', reward: { kind: 'FIXED', amount: 900n } });
    expect(run({ promotions: [alone, small] }).applied.map((a) => a.promotionId)).toEqual(['gift']);
  });

  it('charges a platform gift to the platform, within the commission of the order', () => {
    const promotions = [platformGift()];
    const out = run({ promotions, orderCommission: 1000n });
    expect(out.totals.platformShare).toBe(1000n);
    expect(out.totals.sellerShare).toBe(0n);
    expect(run({ promotions, orderCommission: 999n }).totals.goodsDiscount).toBe(0n);
  });

  it('gives one unit once when a store and the platform both offer it', () => {
    const out = run({ promotions: [gift(), platformGift()], orderCommission: 5000n });
    expect(out.gifts.map(({ promotionId }) => promotionId)).toEqual(['gift']);
    expect(out.totals.goodsNet).toBe(5000n);
  });

  it('never counts a gift, or what was spread over it, toward the gift of the platform', () => {
    const tea = line('tea', 'tea', 1000n);
    const promotions = [
      gift({ minSpend: 1000n }),
      platformGift({ gift: { productId: 'tea', quantity: 1, maxUnitPrice: 1000n } }),
    ];
    const gifts = (rice: bigint) =>
      run({
        lines: [line('rice', 'rice', rice), DATES, tea],
        promotions,
        orderCommission: 5000n,
      }).gifts.map(({ promotionId }) => promotionId);
    expect(gifts(4999n)).toEqual(['gift']);
    expect(gifts(5000n)).toEqual(['gift', 'platform-gift']);
  });

  it('gives a gift both to the code and to the first-order choice', () => {
    const code = promo({
      id: 'code',
      type: 'CART_CODE',
      layer: 'PLATFORM_CART',
      sellerId: null,
      code: 'TEN',
      reward: { kind: 'FIXED', amount: 300n },
    });
    const first = promo({
      id: 'first',
      type: 'FIRST_ORDER',
      layer: 'PLATFORM_CART',
      sellerId: null,
      firstOrderOnly: true,
      reward: { kind: 'FIXED', amount: 200n },
    });
    const promotions = [platformGift(), code, first];
    const over = { promotions, isFirstOrder: true, orderCommission: 5000n };
    expect(run({ ...over, code: 'TEN' }).totals.goodsDiscount).toBe(1300n);
    expect(run(over).totals.goodsDiscount).toBe(1200n);
  });

  it('does not depend on the order of the cart and leaves something to pay on every line', () => {
    const lines = [RICE, DATES, line('tea', 'tea', 733n, 3), line('oil', 'oil', 1n)];
    const promotions = [gift({}, { quantity: 2 }), promo({ id: 'ten' })];
    const out = run({ lines, promotions });
    expect(run({ lines: [...lines].reverse(), promotions: [...promotions].reverse() })).toEqual(
      out,
    );
    expect(out.lines.every((result) => result.net > 0n)).toBe(true);
    const spread = out.lines.flatMap((result) => result.allocations);
    expect(spread.reduce((sum, { amount }) => sum + amount, 0n)).toBe(out.totals.goodsDiscount);
  });

  it('refuses a gift without its terms, or a platform gift without its one store', () => {
    const refused = (promotion: CalculationPromotion) =>
      calculateDiscounts(inputOf({ promotions: [promotion] }));
    const wrong = { ok: false, error: { path: 'promotions.gift' } };
    expect(refused({ ...gift(), gift: null })).toMatchObject(wrong);
    expect(refused(gift({}, { quantity: 0 }))).toMatchObject(wrong);
    expect(refused(platformGift({ sellerIds: null }))).toMatchObject(wrong);
    expect(refused(platformGift({ sellerIds: ['s1', 's2'] }))).toMatchObject(wrong);
  });

  describe('what the buyer is told', () => {
    const terms = { maxUnitPrice: 1000n, selectedGoods: false };
    const told = { ...terms, sellerId: 's1', productId: 'dates', units: 1 };

    it('says a gift is given', () => {
      expect(offers({})).toEqual([{ ...told, state: 'given', remaining: null }]);
    });

    it('says it is earned only when adding it makes it free', () => {
      expect(offers({ lines: [RICE] })).toEqual([{ ...told, state: 'earned', remaining: null }]);
      expect(offers({ lines: [RICE], promotions: [gift({ budgetRemaining: 999n })] })).toEqual([]);
      const lines = [RICE];
      const promotions = [platformGift()];
      expect(offers({ lines, promotions, orderCommission: 999n })).toEqual([]);
      expect(offers({ lines, promotions, orderCommission: 1000n })).toHaveLength(1);
    });

    it('says how much more to spend, with the gift in the cart or not', () => {
      const small = line('rice', 'rice', 1200n);
      const near = [{ ...told, state: 'spend-more', remaining: 3800n }];
      expect(offers({ lines: [small] })).toEqual(near);
      expect(offers({ lines: [small, DATES] })).toEqual(near);
    });

    it('asks for one more unit when the units in the cart earned the gift', () => {
      const lines = [line('dates', 'dates', 1000n, 5)];
      expect(offers({ lines })).toEqual([{ ...told, state: 'earned', remaining: null }]);
    });

    it('names one gift per store: the given one, else an earned one, else the nearest', () => {
      const tea = gift({ id: 'a-tea', minSpend: 9000n }, { productId: 'tea' });
      const promotions = [tea, gift()];
      expect(offers({ promotions })[0]).toMatchObject({ productId: 'dates', state: 'given' });
      expect(offers({ promotions, lines: [RICE] })).toEqual([
        { ...told, state: 'earned', remaining: null },
      ]);
      const lines = [line('rice', 'rice', 1200n)];
      expect(offers({ promotions, lines })).toEqual([
        { ...told, state: 'spend-more', remaining: 3800n },
      ]);
    });

    it('names only as many units as are all free: an added unit that would be paid is not a gift', () => {
      const promotions = [gift({}, { quantity: 2 })];
      // 45.00 of rice: one of two added units would help to reach the minimum, and be paid.
      expect(offers({ promotions, lines: [line('rice', 'rice', 4500n)] })).toEqual([
        { ...told, units: 2, state: 'spend-more', remaining: 500n },
      ]);
      expect(offers({ promotions, lines: [RICE] })).toEqual([
        { ...told, units: 2, state: 'earned', remaining: null },
      ]);
    });

    it('does not call a gift free that would take the place of another discount', () => {
      const nine = promo({ id: 'nine', reward: { kind: 'FIXED', amount: 900n } });
      const lines = [RICE];
      expect(run({ lines, promotions: [nine] }).totals.goodsDiscount).toBe(900n);
      expect(offers({ lines, promotions: [nine, gift({ combinable: false })] })).toEqual([]);
      expect(offers({ lines, promotions: [nine, gift()] })).toHaveLength(1);
    });

    it('does not call a gift free that makes another discount smaller', () => {
      const lines = [RICE];
      const first = promo({
        id: 'first',
        type: 'FIRST_ORDER',
        layer: 'PLATFORM_CART',
        platformShareBps: 10000,
        sellerId: null,
        firstOrderOnly: true,
        reward: { kind: 'FIXED', amount: 1000n },
      });
      // The commission pays for the gift and only a part of the first-order discount.
      const both = { lines, promotions: [platformGift(), first], isFirstOrder: true };
      expect(offers({ ...both, orderCommission: 1200n })).toEqual([]);
      expect(offers({ ...both, orderCommission: 2000n })).toHaveLength(1);

      // The line cap of 60 % leaves less room for the half-price offer.
      const half = promo({
        id: 'half',
        layer: 'PLATFORM_CART',
        sellerId: null,
        reward: { kind: 'PERCENT', bps: 5000 },
      });
      const dear = gift({ reward: { kind: 'FIXED', amount: 3000n } }, { maxUnitPrice: 3000n });
      const rules = { lineDiscountCapBps: 6000 };
      expect(offers({ lines, promotions: [dear, half], rules })).toEqual([]);
      expect(offers({ lines, promotions: [dear], rules })).toHaveLength(1);
    });

    it('does not call a gift free that a buy X get Y would take into its pool', () => {
      const pool = promo({
        id: 'pool',
        type: 'BUY_X_GET_Y',
        layer: 'ITEM',
        reward: { kind: 'PERCENT', bps: 10000 },
        buyXGetY: { buyQty: 2, getQty: 1, maxRepeats: null },
        productIds: ['rice', 'dates'],
      });
      const lines = [line('rice', 'rice', 3000n, 3)];
      expect(offers({ lines, promotions: [pool, gift()] })).toEqual([]);
    });

    it('asks to spend more only for a gift that is free once that much is added', () => {
      const small = [line('rice', 'rice', 3000n)];
      const near = [{ ...told, state: 'spend-more', remaining: 2000n }];
      const first = promo({
        id: 'first',
        type: 'FIRST_ORDER',
        layer: 'PLATFORM_CART',
        platformShareBps: 10000,
        sellerId: null,
        firstOrderOnly: true,
        reward: { kind: 'FIXED', amount: 1000n },
      });
      // At 50.00 the commission pays for the gift and only a part of the first-order discount.
      const both = { promotions: [platformGift(), first], isFirstOrder: true };
      for (const lines of [small, [...small, DATES]]) {
        expect(offers({ ...both, lines, orderCommission: 1200n })).toEqual([]);
        expect(offers({ ...both, lines, orderCommission: 2000n })).toEqual(near);
      }
      // Ten percent off the rice only: the gift is spread over the rice too, and takes from it.
      const rice = promo({ id: 'rice-10', layer: 'PLATFORM_CART', productIds: ['rice'] });
      expect(offers({ lines: small, promotions: [gift(), rice] })).toEqual([]);
    });

    it('says the same with the gift in the cart when the whole cart has a discount too', () => {
      const small = [line('rice', 'rice', 3000n)];
      const promotions = [gift(), promo({ id: 'ten' })];
      for (const lines of [small, [...small, DATES]]) {
        expect(offers({ lines, promotions })).toEqual([
          { ...told, state: 'spend-more', remaining: 2000n },
        ]);
      }
    });

    it('says it too when more units of the gift are in the cart than are free', () => {
      const lines = [line('rice', 'rice', 3000n), line('dates', 'dates', 1000n, 2)];
      expect(offers({ lines, promotions: [gift({ productIds: ['rice'] })] })).toEqual([
        { ...told, selectedGoods: true, state: 'spend-more', remaining: 2000n },
      ]);
    });

    it('reads the goods still to add after the sale they are in', () => {
      const sale = promo({
        id: 'sale',
        type: 'SELLER_SALE',
        layer: 'ITEM',
        reward: { kind: 'PERCENT', bps: 3000 },
      });
      const lines = [line('rice', 'rice', 4000n)];
      for (const productIds of [null, ['rice', 'oil']]) {
        const promotions = [sale, gift({ productIds })];
        expect(offers({ lines, promotions })).toMatchObject([
          { state: 'spend-more', remaining: 2200n },
        ]);
      }
      // The discount of the added goods is rounded down: never one unit short of the minimum.
      const forty = { ...sale, reward: { kind: 'PERCENT', bps: 4000 } as const };
      const odd = [line('rice', 'rice', 6663n)];
      expect(offers({ lines: odd, promotions: [forty, gift()] })).toMatchObject([
        { state: 'spend-more', remaining: 1002n },
      ]);
    });

    it('finds the gift of a store however many gifts other stores have', () => {
      const others = Array.from({ length: 25 }, (_, n) =>
        platformGift({ id: `a${String(n).padStart(2, '0')}`, sellerIds: ['s9'] }),
      );
      expect(offers({ lines: [RICE], promotions: [...others, gift()] })).toHaveLength(1);
      const many = Array.from({ length: 25 }, (_, n) =>
        gift({ id: `b${String(n).padStart(2, '0')}`, sellerId: 's2', minSpend: 9000n }),
      );
      const lines = [RICE, line('oil', 'oil', 100n, 1, 's2')];
      expect(offers({ lines, promotions: [...many, gift()] })).toMatchObject([
        { sellerId: 's1', state: 'earned' },
        { sellerId: 's2', state: 'spend-more' },
      ]);
    });

    it('says when only some goods count', () => {
      const promotions = [gift({ productIds: ['rice'] })];
      expect(offers({ promotions, lines: [RICE] })).toMatchObject([{ selectedGoods: true }]);
    });

    it('says nothing of a store that is not in the cart', () => {
      expect(offers({ lines: [line('rice', 'rice', 9000n, 1, 's2')] })).toEqual([]);
    });
  });
});
