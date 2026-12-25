import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { MAX_SALE_UNITS, type PromotionsFacade, type SaleUnit } from '../../promotions';
import { saleKeyOf } from '../application/ports/sale-prices';
import { FacadeSalePrices } from './facade-sale-prices';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};

// The adapter over promotions' sale prices: what promotions answers below the unit's own price in
// its own currency is a sale; a refusal or a fault is no sale, never an error, on both Markets.
describe.each([
  ['AU', 'AUD'],
  ['ZZ', 'JPY'],
] as const)('FacadeSalePrices in market %s', (code, currency) => {
  const context: CallContext = testCallContext(
    testMarketContext(code, 'default'),
    'anonymous',
    'sale-price-0001-abc',
  );
  const unit = (n: number): SaleUnit => ({
    offerId: id<'Offer'>(0x1000 + n),
    variantId: id<'Variant'>(0x2000 + n),
    sellerId: id<'Seller'>(0x51),
    productId: id<'Product'>(0x3000 + n),
    price: { amount: 1000n, currency },
  });
  const sale = (amount: bigint, other: string = currency) => ({
    price: { amount, currency: other },
    endsAt: null,
    packDate: null,
  });
  const noScopes = () => Promise.resolve(ok([]));
  const over = (salePrices: PromotionsFacade['salePrices']) =>
    new FacadeSalePrices({ salePrices, saleScopes: noScopes });
  let warned: jest.SpyInstance;
  beforeEach(() => {
    warned = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warned.mockRestore());

  it('passes the context and the units, and answers the sales below the price', async () => {
    const calls: unknown[] = [];
    const found = await over((...args) => {
      calls.push(args);
      return Promise.resolve(ok(new Map([[saleKeyOf(unit(1)), sale(800n)]])));
    }).of(context, [unit(1), unit(2), unit(1)]);

    expect(calls).toEqual([[context, [unit(1), unit(2)]]]);
    expect([...found]).toEqual([[saleKeyOf(unit(1)), sale(800n)]]);
  });

  it('drops an answer that is not below the price or is in another currency', async () => {
    const found = await over(() =>
      Promise.resolve(
        ok(
          new Map([
            [saleKeyOf(unit(1)), sale(1000n)],
            [saleKeyOf(unit(2)), sale(100n, 'EUR')],
          ]),
        ),
      ),
    ).of(context, [unit(1), unit(2)]);
    expect(found.size).toBe(0);
  });

  it('asks in batches promotions accepts', async () => {
    const sizes: number[] = [];
    await over((_context, units) => {
      sizes.push(units.length);
      return Promise.resolve(ok(new Map()));
    }).of(
      context,
      Array.from({ length: MAX_SALE_UNITS + 1 }, (_, n) => unit(n)),
    );
    expect(sizes).toEqual([MAX_SALE_UNITS, 1]);
  });

  it('is no sale when promotions are off, without a log', async () => {
    const found = await over(() => Promise.resolve(err({ code: 'promotions.disabled' }))).of(
      context,
      [unit(1)],
    );
    expect(found.size).toBe(0);
    expect(warned).not.toHaveBeenCalled();
  });

  it('is no sale, and logs only codes, when promotions refuse or throw', async () => {
    const refused = over(() => Promise.resolve(err({ code: 'promotions.unavailable' })));
    const thrown = over(() => Promise.reject(new Error('secret detail')));
    expect((await refused.of(context, [unit(1)])).size).toBe(0);
    expect((await thrown.of(context, [unit(1)])).size).toBe(0);
    expect(warned).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(warned.mock.calls)).not.toMatch(/secret|1000/u);
  });

  it('answers where sales may apply; none while promotions are off, null when they fail', async () => {
    const scope = {
      sellerIds: null,
      productIds: [],
      categoryIds: [],
      brandIds: [],
      goodsKnown: true,
    };
    const scopes = (saleScopes: PromotionsFacade['saleScopes']) =>
      new FacadeSalePrices({ salePrices: () => Promise.resolve(ok(new Map())), saleScopes }).scopes(
        context,
      );
    expect(await scopes(() => Promise.resolve(ok([scope])))).toEqual([scope]);
    expect(await scopes(() => Promise.resolve(err({ code: 'promotions.disabled' })))).toEqual([]);
    expect(warned).not.toHaveBeenCalled();
    expect(await scopes(() => Promise.resolve(err({ code: 'promotions.unavailable' })))).toBeNull();
    expect(await scopes(() => Promise.reject(new Error('down')))).toBeNull();
    expect(warned).toHaveBeenCalledTimes(2);
  });
});
