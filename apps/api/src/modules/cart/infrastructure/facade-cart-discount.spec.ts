import { err, money, ok, parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { PromotionsFacade } from '../../promotions';
import { CART_DISCOUNT_DEADLINE_MS, FacadeCartDiscount } from './facade-cart-discount';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};

describe.each([
  ['AU', 'AUD'],
  ['ZZ', 'JPY'],
] as const)('the automatic discount of a cart in market %s', (code, currency) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'anonymous');
  const line = (n: number, amount: bigint, quantity: number, other: string = currency) => ({
    lineId: id<'CartLine'>(n),
    sellerId: id<'Seller'>(0x51),
    productId: id<'Product'>(0x60 + n),
    unitPrice: money(amount, other),
    quantity,
  });
  const lines = [line(1, 1000n, 2), line(2, 500n, 1)];
  const over = (automaticDiscount: PromotionsFacade['automaticDiscount']) =>
    new FacadeCartDiscount({ automaticDiscount });

  it("passes the context and the server's prices, and answers what promotions says", async () => {
    const asked: unknown[] = [];
    const found = await over((...args) => {
      asked.push(args);
      return Promise.resolve(ok(money(250n, currency)));
    }).automaticDiscount(context, lines);
    expect(found).toEqual(money(250n, currency));
    expect(asked).toEqual([
      [context, lines.map(({ lineId, ...rest }) => ({ ...rest, id: lineId }))],
    ]);
  });

  it.each([
    ['nothing', () => Promise.resolve(ok(null))],
    ['more than the goods', () => Promise.resolve(ok(money(2501n, currency)))],
    ['another currency', () => Promise.resolve(ok(money(100n, 'EUR')))],
    ['a refusal', () => Promise.resolve(err({ code: 'promotions.disabled' as const }))],
    ['a fault', () => Promise.reject(new Error('down'))],
  ])('is nothing for %s', async (_what, answer) => {
    expect(await over(answer).automaticDiscount(context, lines)).toBeNull();
  });

  it('is nothing when promotions is slower than the cart waits', async () => {
    jest.useFakeTimers();
    try {
      const late = over(() => new Promise(() => undefined)).automaticDiscount(context, lines);
      await jest.advanceTimersByTimeAsync(CART_DISCOUNT_DEADLINE_MS);
      expect(await late).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not ask for mixed currencies or without a line', async () => {
    const ask = jest.fn();
    const sut = over(ask as never);
    expect(await sut.automaticDiscount(context, [])).toBeNull();
    expect(await sut.automaticDiscount(context, [...lines, line(3, 1n, 1, 'EUR')])).toBeNull();
    expect(ask).not.toHaveBeenCalled();
  });
});
