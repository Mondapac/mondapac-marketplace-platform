import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import type { MarketingOrderSourceFacade, OrderSourceFacts } from '../../marketing';
import { FacadeOrderSources, ORDER_SOURCE_WAIT_MS } from './facade-order-sources';

const id = <T extends string>(last: string): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-00000000000${last}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const market = testMarketContext('AU', PLATFORM_TENANT_ID);
const context = testCallContext(
  market,
  testAuthenticatedActor(market, {
    population: 'customer',
    accountId: id<'Account'>('1'),
    sessionId: id<'Session'>('2'),
    sellerId: null,
  }),
  'order-sources-1',
);
const ORDER: OrderSourceFacts = {
  orderId: id<'Order'>('3'),
  promotionIds: [id<'Promotion'>('4')],
  campaignLink: 'eid-bread.1766570400',
};

describe('FacadeOrderSources', () => {
  const told: OrderSourceFacts[] = [];
  let answer: () => ReturnType<MarketingOrderSourceFacade['recordOrderSource']>;
  const sources = new FacadeOrderSources({
    recordOrderSource: (_context, facts) => {
      told.push(facts);
      return answer();
    },
  });
  beforeEach(() => {
    told.length = 0;
    answer = () => Promise.resolve(ok({ recorded: true }));
  });

  it('passes the facts on, and asks nothing for an order from neither a code nor a link', async () => {
    await sources.record(context, ORDER);
    expect(told).toEqual([ORDER]);
    await sources.record(context, { ...ORDER, promotionIds: [], campaignLink: null });
    expect(told).toHaveLength(1);
  });

  it('never fails the order when marketing refuses or breaks', async () => {
    answer = () => Promise.resolve(err({ code: 'access.denied' }));
    await expect(sources.record(context, ORDER)).resolves.toBeUndefined();
    answer = () => Promise.reject(new Error('database down'));
    await expect(sources.record(context, ORDER)).resolves.toBeUndefined();
  });

  it('does not keep the buyer waiting for a slow marketing', async () => {
    jest.useFakeTimers();
    try {
      answer = () => new Promise(() => undefined);
      const recorded = sources.record(context, ORDER);
      await jest.advanceTimersByTimeAsync(ORDER_SOURCE_WAIT_MS);
      await expect(recorded).resolves.toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });
});
