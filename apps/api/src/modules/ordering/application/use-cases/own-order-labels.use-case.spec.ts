import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { OrderLabelsReader } from '../ports/order-labels.reader';
import { OwnOrderLabelsQuery } from './own-order-labels.use-case';
import { OwnOrderOfReferenceQuery } from './own-order-of-reference.use-case';

// How a seller's own pages name its orders (accounting PR 2.4): the seller is always the session's.
// That another seller's order is absent is the db-spec's.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SELLER = id<'Seller'>(0x61);
const PART = id<'SellerOrder'>(2);

describe.each(TEST_MARKETS)("a seller's own order labels in market %s", (code) => {
  const market = testMarketContext(code, 'default');
  const contextOf = (population: 'admin' | 'seller' | 'customer') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id<'Account'>(0xa1),
        sessionId: id<'Session'>(0x51),
        sellerId: population === 'seller' ? SELLER : null,
      }),
      'own-order-labels',
    );
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let reads: unknown[][];
  const labels: OrderLabelsReader = {
    labelsOf: (_market, orderIds, sellerOrderIds, sellerId) => {
      reads.push([orderIds, sellerOrderIds, sellerId]);
      return Promise.resolve({ orders: new Map(), sellerOrders: new Map() });
    },
    orderOf: (_market, reference, sellerId) => {
      reads.push([reference, sellerId]);
      return Promise.resolve(id<'Order'>(1));
    },
  };
  const deps = { unitOfWork: new FakeUnitOfWork(), labels };
  const ask = (sellerOrderIds: unknown, context = contextOf('seller')) =>
    new OwnOrderLabelsQuery(gate, deps).execute(context, { sellerOrderIds } as never);
  const find = (reference: unknown, context = contextOf('seller')) =>
    new OwnOrderOfReferenceQuery(gate, deps).execute(context, { reference } as never);

  beforeEach(() => {
    reads = [];
  });

  it('reads only for the seller of the session', async () => {
    expect((await ask([PART, PART])).ok).toBe(true);
    expect(await find('mp 7k3d 9qxa')).toEqual(ok(id<'Order'>(1)));
    expect(reads).toEqual([
      [[], [PART], SELLER],
      [{ code: '7K3D9QXA', position: null }, SELLER],
    ]);
  });

  it('refuses a bad request, and anyone but a seller with the key', async () => {
    for (const query of [OwnOrderLabelsQuery, OwnOrderOfReferenceQuery]) {
      expect(query.access.rule).toEqual({
        kind: 'permissions',
        allOf: ['ordering.seller-order.view'],
      });
    }
    expect(await ask(['nope'])).toEqual(err({ code: 'validation.failed' }));
    expect(await find('Kitchens!')).toEqual(err({ code: 'validation.failed' }));
    for (const population of ['admin', 'customer'] as const) {
      expect(await ask([PART], contextOf(population))).toMatchObject({
        error: { code: 'access.denied' },
      });
      expect(await find('MP-7K3D-9QXA', contextOf(population))).toMatchObject({
        error: { code: 'access.denied' },
      });
    }
    expect(reads).toEqual([]);
  });
});
