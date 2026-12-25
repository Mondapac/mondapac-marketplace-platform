import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { PromotionsFacade } from '../../promotions';
import { FacadeWasPriceCheck } from './facade-was-price-check';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const UNIT = {
  offerId: id<'Offer'>(0x1001),
  variantId: id<'Variant'>(0x2001),
  sellerId: id<'Seller'>(0x51),
  productId: id<'Product'>(0x3001),
};

// The adapter over promotions' was-price rule: only an ok "eligible" answer is a yes; a refusal of
// any kind or a fault is "no" (fail closed), on both Market fixtures.
describe.each([
  ['AU', 'AUD'],
  ['ZZ', 'JPY'],
] as const)('FacadeWasPriceCheck in market %s', (code, currency) => {
  const context: CallContext = testCallContext(
    testMarketContext(code, 'default'),
    'anonymous',
    'was-price-0001-abc',
  );
  const ASK = { ...UNIT, price: { amount: 1000n, currency } };
  const check = (behaviour: () => Promise<unknown>) => {
    const calls: unknown[][] = [];
    const promotions = {
      wasPricesEligible: (...args: unknown[]) => {
        calls.push(args);
        return behaviour();
      },
    } as unknown as PromotionsFacade;
    return { sut: new FacadeWasPriceCheck(promotions), calls };
  };

  it('is yes for an eligible answer and passes the context and the whole list unchanged', async () => {
    const { sut, calls } = check(() => Promise.resolve(ok([true, false])));

    expect(await sut.eligible(context, [ASK, ASK])).toEqual([true, false]);
    expect(calls).toEqual([[context, [ASK, ASK]]]);
  });

  it('is no for an ask without an answer', async () => {
    const { sut } = check(() => Promise.resolve(ok([])));
    expect(await sut.eligible(context, [ASK, ASK])).toEqual([false, false]);
  });

  it.each([
    { code: 'promotions.disabled' },
    { code: 'promotions.unavailable' },
    { code: 'validation.failed', fields: [{ path: 'price', code: 'value' }] },
    { code: 'access.denied' },
  ])('is no for a refusal ($code)', async (error) => {
    const { sut } = check(() => Promise.resolve(err(error)));
    expect(await sut.eligible(context, [ASK, ASK])).toEqual([false, false]);
  });

  it('asks nothing for an empty list', async () => {
    const { sut, calls } = check(() => Promise.resolve(ok([])));
    expect(await sut.eligible(context, [])).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('is no when promotions throws', async () => {
    const { sut } = check(() => Promise.reject(new Error('down')));
    expect(await sut.eligible(context, [ASK, ASK])).toEqual([false, false]);
  });
});
