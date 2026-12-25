import { parseId } from '@mondapac/shared-kernel';
import type { Id, Money } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { allowedWasPrices, cardSalesOf, SALE_DEADLINE_MS } from './sale-facts';
import type { SaleUnitRef } from './ports/sale-prices';
import { StubSalePrices } from './testing/stub-sale-prices';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};

// The sale of a card (marketing plan PR 2.5): the lowest price now over the card's units, the
// struck-through price only when it is the lowest earlier price and the rule allows it.
describe.each([
  ['AU', 'AUD'],
  ['ZZ', 'JPY'],
] as const)('the sale of a card in market %s', (code, currency) => {
  const context = testCallContext(
    testMarketContext(code, 'default'),
    'anonymous',
    'sale-facts-0001-abc',
  );
  const money = (amount: bigint): Money => ({ amount, currency });
  const unit = (variantNo: number, amount: bigint, offerNo = 1): SaleUnitRef => ({
    offerId: id<'Offer'>(0x1000 + offerNo),
    variantId: id<'Variant'>(0x2000 + variantNo),
    sellerId: id<'Seller'>(0x51),
    productId: id<'Product'>(0x3000 + offerNo),
    price: money(amount),
  });
  let sales: StubSalePrices;
  let allowed: boolean;
  let askedWas: bigint[];
  const cards = (...lists: SaleUnitRef[][]) =>
    cardSalesOf(
      {
        sales,
        wasPrice: {
          eligible: (_context, asks) => {
            askedWas.push(...asks.map(({ price }) => price.amount));
            return Promise.resolve(asks.map(() => allowed));
          },
        },
      },
      context,
      lists,
    );
  beforeEach(() => {
    sales = new StubSalePrices();
    allowed = true;
    askedWas = [];
  });

  it('is the lowest price now, with the earlier price struck through when the rule allows it', async () => {
    sales.set(unit(1, 1000n), money(800n));
    const units = [unit(1, 1000n), unit(2, 1500n)];
    expect(await cards(units)).toEqual([
      { from: money(800n), varies: true, was: money(1000n), endsAt: null, packDate: null },
    ]);
    allowed = false;
    expect(await cards(units)).toEqual([
      { from: money(800n), varies: true, was: null, endsAt: null, packDate: null },
    ]);
  });

  it('does not strike a price that was not the lowest before the sale', async () => {
    sales.set(unit(2, 1500n), money(900n));
    expect(await cards([unit(1, 1000n), unit(2, 1500n)])).toEqual([
      { from: money(900n), varies: true, was: null, endsAt: null, packDate: null },
    ]);
    expect(askedWas).toEqual([]);
  });

  it('says the date on the pack of the units at that price, and of no others (PR 2.4)', async () => {
    const packDate = { kind: 'USE_BY', date: '2026-12-31' } as const;
    sales.set(unit(1, 1000n), money(500n), null, packDate);
    sales.set(unit(2, 1500n), money(800n));
    const dated = async (units: SaleUnitRef[]) => (await cards(units))[0]?.packDate;
    expect(await dated([unit(1, 1000n), unit(2, 1500n)])).toEqual(packDate);
    sales.set(unit(2, 1500n), money(400n));
    expect(await dated([unit(1, 1000n), unit(2, 1500n)])).toBeNull();
  });

  it('is null when a unit without a sale is still the cheapest', async () => {
    sales.set(unit(2, 1500n), money(1200n));
    expect(await cards([unit(1, 1000n), unit(2, 1500n)])).toEqual([null]);
  });

  it('does not vary when every unit costs the same now', async () => {
    sales.set(unit(1, 1000n), money(800n));
    sales.set(unit(2, 1000n), money(800n));
    expect(await cards([unit(1, 1000n), unit(2, 1000n)])).toMatchObject([{ varies: false }]);
  });

  it('reads a whole list in one question, in order, and nothing for a list without units', async () => {
    sales.set(unit(1, 1000n, 2), money(700n));
    const found = await cards([], [unit(1, 1000n, 1)], [unit(1, 1000n, 2)]);
    expect(found.map((sale) => sale?.from.amount ?? null)).toEqual([null, null, 700n]);
    expect(sales.asked).toHaveLength(1);
    await cards([], []);
    expect(sales.asked).toHaveLength(1);
  });

  it('is no sale when the sales fail or do not come in time', async () => {
    sales.set(unit(1, 1000n), money(800n));
    sales.failing = true;
    expect(await cards([unit(1, 1000n)])).toEqual([null]);

    jest.useFakeTimers();
    try {
      sales.of = () => new Promise(() => undefined);
      const late = cards([unit(1, 1000n)]);
      await jest.advanceTimersByTimeAsync(SALE_DEADLINE_MS);
      expect(await late).toEqual([null]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('asks the was-price rule once for a whole list and keeps the order', async () => {
    const lists: number[] = [];
    const asks = [unit(1, 1000n), null, unit(2, 2000n), unit(3, 3000n)];
    const answer = await allowedWasPrices(
      {
        eligible: (_context, list) => {
          lists.push(list.length);
          return Promise.resolve([true, false, true]);
        },
      },
      context,
      asks,
    );
    expect(answer).toEqual([money(1000n), null, null, money(3000n)]);
    expect(lists).toEqual([3]);
  });

  it('asks a list over the limit in parts', async () => {
    const lists: number[] = [];
    const asks = Array.from({ length: 201 }, (_, n) => unit(n, 1000n));
    const answer = await allowedWasPrices(
      {
        eligible: (_context, list) => {
          lists.push(list.length);
          return Promise.resolve(list.map(() => true));
        },
      },
      context,
      asks,
    );
    expect(answer).toEqual(asks.map(() => money(1000n)));
    expect(lists).toEqual([200, 1]);
  });

  it('strikes nothing when the rule fails or does not answer in time', async () => {
    const asks = [unit(1, 1000n), unit(2, 1000n)];
    const down = { eligible: () => Promise.reject(new Error('down')) };
    expect(await allowedWasPrices(down, context, asks)).toEqual([null, null]);
    jest.useFakeTimers();
    try {
      const late = allowedWasPrices(
        { eligible: () => new Promise(() => undefined) },
        context,
        asks,
      );
      await jest.advanceTimersByTimeAsync(SALE_DEADLINE_MS);
      expect(await late).toEqual([null, null]);
    } finally {
      jest.useRealTimers();
    }
  });
});
