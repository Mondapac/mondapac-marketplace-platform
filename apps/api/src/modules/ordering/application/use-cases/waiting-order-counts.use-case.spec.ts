import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import { expectSystemOnly, openGate } from '../../../../../test/support/system-only-denial';
import { TEST_MARKETS } from '../../../../../test/support/test-config';
import type { WaitingOrdersReader } from '../ports/waiting-orders.reader';
import { MAX_WAITING_COUNT_SELLERS, WaitingOrderCounts } from './waiting-order-counts.use-case';

// The number a phone notification carries: how many paid orders wait for each seller, now.

const NOW = Temporal.Instant.from('2026-12-23T10:00:00Z');
const seller = (n: number): Id<'Seller'> => {
  const parsed = parseId<'Seller'>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};

describe.each(TEST_MARKETS)('waitingOrderCounts in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const reads: unknown[] = [];
  const orders: WaitingOrdersReader = {
    ofSeller: (on, sellerId, now) => {
      reads.push([on.marketId, sellerId, now]);
      const group = { method: 'pickup' as const, nearestAcceptBy: null, newestPaidAt: NOW };
      return Promise.resolve(
        sellerId === seller(1)
          ? [
              { ...group, count: 2 },
              { ...group, method: 'same_day' as const, count: 1 },
            ]
          : [],
      );
    },
    counterOf: () => Promise.reject(new Error('not read here')),
  };
  const useCase = new WaitingOrderCounts(openGate(), {
    unitOfWork: new FakeUnitOfWork(),
    orders,
    clock: new FixedClock(NOW),
  });

  it('is for the system only', () =>
    expectSystemOnly(code, (context) => useCase.execute(context, { sellerIds: [seller(1)] })));

  it('adds up the delivery methods, once per seller, and answers 0 for none', async () => {
    const result = await useCase.execute(testCallContext(market, 'system', 'waiting-0001'), {
      sellerIds: [seller(1), seller(2), seller(1)],
    });
    expect(result).toEqual({
      ok: true,
      value: new Map([
        [seller(1), 3],
        [seller(2), 0],
      ]),
    });
    expect(reads).toEqual([
      [code, seller(1), NOW],
      [code, seller(2), NOW],
    ]);
  });

  it('refuses an oversized question as a mistake of the caller', async () => {
    const sellerIds = Array.from({ length: MAX_WAITING_COUNT_SELLERS + 1 }, (_, n) =>
      seller(n + 1),
    );
    await expect(
      useCase.execute(testCallContext(market, 'system', 'waiting-0002'), { sellerIds }),
    ).rejects.toThrow(RangeError);
  });
});
