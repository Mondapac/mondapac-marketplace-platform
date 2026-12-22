import { money } from '@mondapac/shared-kernel';
import type { Money } from '@mondapac/shared-kernel';
import {
  budgetIsBuyersOwn,
  planBasket,
  type BasketCandidate,
  type BasketItem,
  type BasketPlanInput,
  type CartMode,
} from './plan-basket';

// The economic basket (stage 2, S2-B): goal `cheapest` and the budget mode. Pure and
// deterministic; every fixture runs in two currencies (the Market fixtures of CLAUDE.md), and the
// store logic in both cart modes.

const CURRENCIES = ['AUD', 'NZD'] as const;

describe.each(CURRENCIES)('planBasket, economic basket (%s)', (currency) => {
  const price = (cents: number): Money => money(BigInt(cents), currency);
  const cand = (
    offer: string,
    seller: string,
    name: string,
    cents: number,
    extra: Partial<BasketCandidate> = {},
  ): BasketCandidate => ({
    offerId: offer,
    productId: `p-${offer}`,
    sellerId: seller,
    sellerName: `Store ${seller}`,
    name,
    price: price(cents),
    priceFrom: false,
    taxInclusive: true,
    regularPrice: null,
    ...extra,
  });
  const item = (
    text: string,
    quantity = 1,
    unit: BasketItem['unit'] = null,
    priority?: BasketItem['priority'],
  ): BasketItem => ({ text, quantity, unit, ...(priority === undefined ? {} : { priority }) });
  const plan = (
    mode: CartMode,
    items: readonly BasketItem[],
    candidates: BasketPlanInput['candidates'],
    extra: Partial<BasketPlanInput> = {},
  ) => planBasket({ items, candidates, mode, goal: 'cheapest', ...extra });

  const RICE = [
    cand('o1', 'A', 'Basmati Rice 1 kg', 500),
    cand('o2', 'B', 'Basmati Rice 2 kg', 900),
  ];

  describe('picks', () => {
    it('takes the lowest price per kilo, keeps the usual pick and says why', () => {
      const result = plan('multi-store', [item('basmati rice', 2, 'kg')], [RICE]);
      const [store] = result.stores;
      expect(store!.sellerId).toBe('B');
      const [line] = store!.lines;
      expect(line).toMatchObject({ offerId: 'o2', quantity: 1, lineTotal: price(900) });
      expect(line!.economy!.reasons).toEqual(['bigger-pack', 'substitute']);
      expect(line!.economy!.unitPrice).toEqual({ price: price(450), per: 'kg' });
      expect(line!.economy!.usual).toMatchObject({ offerId: 'o1', quantity: 2, price: price(500) });
      // The usual pick is the buyer's "keep my brand", so it is not offered twice.
      expect(line!.alternatives.map((option) => option.offerId)).toEqual([]);
      expect(result.usualTotal).toEqual(price(1000));
      expect(result.savings).toEqual(price(100));
      expect(result.goal).toBe('cheapest');
      expect(result.deliveryShownAtCheckout).toBe(true);
    });

    it('names the same product from another store as a cheaper store, not a substitute', () => {
      const result = plan(
        'multi-store',
        [item('milk', 2, 'l')],
        [
          [
            cand('o1', 'A', 'Full Cream Milk 2 L', 420, { productId: 'milk' }),
            cand('o2', 'B', 'Full Cream Milk 2 L', 390, { productId: 'milk' }),
          ],
        ],
      );
      const line = result.stores[0]!.lines[0]!;
      expect(line.offerId).toBe('o2');
      expect(line.economy!.reasons).toEqual(['cheaper-store']);
      expect(line.economy!.unitPrice).toEqual({ price: price(195), per: 'l' });
      expect(result.savings).toEqual(price(30));
    });

    it('marks a special from the regular price pricing answered', () => {
      const result = plan(
        'multi-store',
        [item('olive oil', 1, 'l')],
        [
          [
            cand('o1', 'A', 'Olive Oil 1 L', 1200),
            cand('o2', 'A', 'Olive Oil 1 L', 990, { regularPrice: price(1300) }),
          ],
        ],
      );
      const line = result.stores[0]!.lines[0]!;
      expect(line.offerId).toBe('o2');
      expect(line.economy!.reasons).toEqual(['special', 'substitute']);
      // A special that is the usual pick itself has the chip and no usual beside it.
      const alone = plan(
        'multi-store',
        [item('olive oil', 1, 'l')],
        [[cand('o2', 'A', 'Olive Oil 1 L', 990, { regularPrice: price(1300) })]],
      );
      expect(alone.stores[0]!.lines[0]!.economy).toEqual({
        reasons: ['special'],
        unitPrice: { price: price(990), per: 'l' },
        usual: null,
      });
      expect(alone.savings).toBeNull();
      expect(alone.usualTotal).toEqual(price(990));
    });

    it('compares items by the price of one for a count', () => {
      const result = plan(
        'multi-store',
        [item('lemons', 6)],
        [[cand('o1', 'A', 'Lemons', 80), cand('o2', 'B', 'Lemons', 70)]],
      );
      const line = result.stores[0]!.lines[0]!;
      expect(line).toMatchObject({ offerId: 'o2', quantity: 6, lineTotal: price(420) });
      expect(line.economy!.unitPrice).toEqual({ price: price(70), per: 'each' });
      expect(result.savings).toEqual(price(60));
    });

    it('rounds the unit price half up to the minor unit', () => {
      const result = plan(
        'multi-store',
        [item('flour', 750, 'g')],
        [[cand('o1', 'A', 'Plain Flour 750 g', 301)]],
      );
      // 301 / 0.75 = 401.33…
      expect(result.stores[0]!.lines[0]!.economy!.unitPrice).toEqual({
        price: price(401),
        per: 'kg',
      });
    });

    it('takes the lower line total when the price per kilo is the same, then the search order', () => {
      const result = plan(
        'multi-store',
        [item('sugar', 1, 'kg')],
        [
          [
            cand('o1', 'A', 'White Sugar 2 kg', 400),
            cand('o2', 'B', 'White Sugar 1 kg', 200),
            cand('o3', 'C', 'White Sugar 1 kg', 200),
          ],
        ],
      );
      expect(result.stores[0]!.lines[0]!.offerId).toBe('o2');
    });

    it('may pick a bigger pack that costs more in all, and then shows no savings', () => {
      const result = plan(
        'multi-store',
        [item('rice', 1, 'kg')],
        [[cand('o1', 'A', 'Rice 1 kg', 500), cand('o2', 'B', 'Rice 2 kg', 800)]],
      );
      const line = result.stores[0]!.lines[0]!;
      expect(line.offerId).toBe('o2');
      expect(line.economy!.reasons).toContain('bigger-pack');
      expect(result.usualTotal).toEqual(price(500));
      expect(result.savings).toBeNull();
    });

    it('never picks a result that needs the buyer (unknown size, from price, partial name)', () => {
      const result = plan(
        'multi-store',
        [item('basmati rice', 1, 'kg')],
        [
          [
            cand('o1', 'A', 'Basmati Rice 1 kg', 500),
            cand('o2', 'B', 'Basmati Rice', 100),
            cand('o3', 'C', 'Basmati Rice 1 kg', 100, { priceFrom: true }),
            cand('o4', 'D', 'Rice 1 kg', 100),
          ],
        ],
      );
      expect(result.stores[0]!.lines[0]!.offerId).toBe('o1');
      expect(result.stores[0]!.lines[0]!.economy!.usual).toBeNull();
    });

    it('shows no savings when a "from" price is in either total', () => {
      const result = plan(
        'multi-store',
        [item('tea', 1)],
        [[cand('o1', 'A', 'Tea', 900), cand('o2', 'B', 'Tea', 500, { priceFrom: true })]],
      );
      // A count with a "from" price fits, so it can be the pick.
      expect(result.totalIsFrom).toBe(true);
      expect(result.savings).toBeNull();
    });

    it('leaves best-match untouched: no economy, no usual total, no savings, no budget', () => {
      const result = plan('multi-store', [item('basmati rice', 2, 'kg')], [RICE], {
        goal: 'best-match',
        budget: price(1),
      });
      expect(result.stores[0]!.lines[0]).toMatchObject({ offerId: 'o1', economy: null });
      expect(result.usualTotal).toBeNull();
      expect(result.savings).toBeNull();
      expect(result.budget).toBeNull();
    });

    it('gives the same basket for the same input', () => {
      const input = [item('basmati rice', 2, 'kg'), item('lemons', 3)];
      const candidates = [RICE, [cand('o5', 'A', 'Lemons', 80), cand('o6', 'C', 'Lemons', 80)]];
      expect(plan('multi-store', input, candidates)).toEqual(
        plan('multi-store', input, candidates),
      );
      expect(plan('single-store', input, candidates)).toEqual(
        plan('single-store', input, candidates),
      );
    });
  });

  describe('single-store', () => {
    it('ranks the stores by coverage, then by the total of their own cheapest picks', () => {
      const result = plan(
        'single-store',
        [item('basmati rice', 2, 'kg'), item('lemons', 4)],
        [
          [
            cand('a1', 'A', 'Basmati Rice 1 kg', 450),
            cand('a2', 'A', 'Basmati Rice 2 kg', 800),
            cand('b1', 'B', 'Basmati Rice 2 kg', 850),
          ],
          [cand('a3', 'A', 'Lemons', 90), cand('b2', 'B', 'Lemons', 60)],
        ],
      );
      // A: 800 + 360 = 1160; B: 850 + 240 = 1090. Both cover both lines.
      expect(result.stores.map((store) => store.sellerId)).toEqual(['B']);
      expect(result.total).toEqual(price(1090));
      expect(result.alternativeStores).toEqual([
        { sellerId: 'A', sellerName: 'Store A', covered: 2, total: price(1160) },
      ]);
    });

    it('keeps the usual pick of the chosen store beside its economic pick', () => {
      const result = plan(
        'single-store',
        [item('basmati rice', 2, 'kg')],
        [
          [
            cand('a1', 'A', 'Basmati Rice 1 kg', 450),
            cand('a2', 'A', 'Basmati Rice 2 kg', 800),
            cand('b1', 'B', 'Basmati Rice 1 kg', 400),
          ],
        ],
      );
      // A: 800 (2 kg pack); B: 800 (two 1 kg packs); same total, A first by id.
      const line = result.stores[0]!.lines[0]!;
      expect(line).toMatchObject({ sellerId: 'A', offerId: 'a2' });
      expect(line.economy!.usual).toMatchObject({ offerId: 'a1', sellerId: 'A', quantity: 2 });
      expect(result.usualTotal).toEqual(price(900));
      expect(result.savings).toEqual(price(100));
    });
  });

  describe('budget', () => {
    const LIST = [
      item('basmati rice', 2, 'kg', 1),
      item('lemons', 4),
      item('chocolate', 1, null, 3),
      item('olive oil', 1, 'l', 2),
    ];
    const CANDIDATES = [
      [cand('o1', 'A', 'Basmati Rice 2 kg', 900)],
      [cand('o2', 'A', 'Lemons', 50)],
      [cand('o3', 'A', 'Chocolate', 400)],
      [cand('o4', 'B', 'Olive Oil 1 L', 1000)],
    ];

    it.each<CartMode>(['multi-store', 'single-store'])(
      'leaves nothing out when the total fits (%s)',
      (mode) => {
        const result = plan(mode, LIST.slice(0, 3), CANDIDATES.slice(0, 3), {
          budget: price(1500),
        });
        expect(result.budget).toEqual({ limit: price(1500), within: true, left: [] });
        expect(result.total).toEqual(price(1500));
      },
    );

    it('leaves out the lowest priority first, then the last line of the same priority', () => {
      // 900 + 200 + 400 + 1000 = 2500.
      const result = plan('multi-store', LIST, CANDIDATES, { budget: price(1500) });
      // Chocolate (3) goes first: 2100; then olive oil (2, last in the list): 1100.
      expect(result.budget).toEqual({
        limit: price(1500),
        within: true,
        left: [
          { itemIndex: 2, text: 'chocolate', lineTotal: price(400) },
          { itemIndex: 3, text: 'olive oil', lineTotal: price(1000) },
        ],
      });
      expect(result.stores.flatMap((store) => store.lines.map((line) => line.text))).toEqual([
        'basmati rice',
        'lemons',
      ]);
      expect(result.total).toEqual(price(1100));
      // The usual total covers the same lines as the economic total.
      expect(result.usualTotal).toEqual(price(1100));
      expect(result.stores.map((store) => store.sellerId)).toEqual(['A']);
    });

    it('keeps the lines of priority 1 and says the budget is not met', () => {
      const result = plan('multi-store', LIST, CANDIDATES, { budget: price(500) });
      expect(result.budget!.within).toBe(false);
      expect(result.budget!.left.map((line) => line.itemIndex)).toEqual([1, 2, 3]);
      expect(result.stores.flatMap((store) => store.lines.map((line) => line.text))).toEqual([
        'basmati rice',
      ]);
    });

    it('leaves every line but priority 1 out for a very small budget', () => {
      const result = plan('multi-store', LIST, CANDIDATES, { budget: price(1) });
      expect(result.budget!.within).toBe(false);
      expect(result.total).toEqual(price(900));
      expect(result.budget!.left).toHaveLength(3);
    });

    it('keeps a line whose price is a lower bound ("from") within the budget count', () => {
      const result = plan(
        'multi-store',
        [item('tea', 1), item('lemons', 2, null, 3)],
        [[cand('o5', 'A', 'Tea', 400, { priceFrom: true })], [cand('o6', 'A', 'Lemons', 50)]],
        { budget: price(450) },
      );
      // 400 ("from") + 100 > 450: the lemons go; the total is still a lower bound.
      expect(result.budget!.left.map((line) => line.text)).toEqual(['lemons']);
      expect(result.totalIsFrom).toBe(true);
    });

    it('ignores a budget in another currency', () => {
      const other = money(100n, currency === 'AUD' ? 'NZD' : 'AUD');
      const result = plan('multi-store', LIST, CANDIDATES, { budget: other });
      expect(result.budget).toBeNull();
      expect(result.total).toEqual(price(2500));
    });
  });
});

describe('budgetIsBuyersOwn', () => {
  it.each([
    [150, 'a weekly basket for 4 under $150'],
    [150, 'سبد هفتگی با ۱۵۰ دلار'],
    [150, 'budget 150.00'],
    [1500, 'no more than 1,500 please'],
    [99.5, 'up to 99.50'],
    [80, 'ارزان‌ترین سبد با ۸۰ دلار'],
    [60, 'I have 60 dollars'],
  ])('accepts %s from "%s"', (budget, text) => {
    expect(budgetIsBuyersOwn(budget, [text])).toBe(true);
  });

  it('refuses a number the buyer did not write', () => {
    expect(budgetIsBuyersOwn(150, ['the cheapest basket for 4 people'])).toBe(false);
    expect(budgetIsBuyersOwn(15, ['under 150'])).toBe(false);
  });

  it('refuses a number of the list that is not a budget (a quantity or a count)', () => {
    expect(budgetIsBuyersOwn(2, ['cheapest 2 kg rice and milk under $30'])).toBe(false);
    expect(budgetIsBuyersOwn(4, ['weekly basket for 4 under $150'])).toBe(false);
    expect(budgetIsBuyersOwn(12, ['12 eggs, cheapest'])).toBe(false);
    expect(budgetIsBuyersOwn(30, ['cheapest 2 kg rice and milk under $30'])).toBe(true);
    expect(budgetIsBuyersOwn(200, ['زیر ۲۰۰ لطفاً'])).toBe(true);
  });
});
