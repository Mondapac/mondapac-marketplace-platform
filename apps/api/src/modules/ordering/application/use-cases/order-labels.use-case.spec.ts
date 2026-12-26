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
import { MAX_ORDER_LABELS } from '../../contracts/ordering-order-labels.facade';
import type { OrderLabelsReader } from '../ports/order-labels.reader';
import { OrderLabelsQuery } from './order-labels.use-case';
import { OrderOfReferenceQuery } from './order-of-reference.use-case';

// How another module's admin pages name an order (accounting PR 0.2): who may ask, what is refused
// before the read, and that a reference is read the way people type it. The SQL has its db-spec.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ORDER = id<'Order'>(1);

describe.each(TEST_MARKETS)('order labels in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const contextOf = (population: 'admin' | 'seller' | 'customer') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id<'Account'>(0xa1),
        sessionId: id<'Session'>(0x51),
        sellerId: population === 'seller' ? id<'Seller'>(0x61) : null,
      }),
      'order-labels',
    );
  const admin = contextOf('admin');
  let unit: FakeUnitOfWork;
  let reads: unknown[][];
  let labels: OrderLabelsReader;
  let allowed: boolean;
  const gate = createUseCaseGate(markets, {
    check: () =>
      Promise.resolve(
        allowed ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
      ),
  });
  const ask = (request: unknown, context = admin) =>
    new OrderLabelsQuery(gate, { unitOfWork: unit, labels }).execute(context, request as never);
  const find = (reference: unknown, context = admin) =>
    new OrderOfReferenceQuery(gate, { unitOfWork: unit, labels }).execute(context, {
      reference,
    } as never);

  beforeEach(() => {
    unit = new FakeUnitOfWork();
    reads = [];
    allowed = true;
    labels = {
      labelsOf: (_market, orderIds, sellerOrderIds) => {
        reads.push([orderIds, sellerOrderIds]);
        return Promise.resolve({
          orders: new Map([[ORDER, 'MP-7K3D-9QXA']]),
          sellerOrders: new Map(),
        });
      },
      orderOf: (_market, reference) => {
        reads.push([reference]);
        return Promise.resolve(ORDER);
      },
    };
  });

  it('asks for the order key', () => {
    for (const query of [OrderLabelsQuery, OrderOfReferenceQuery]) {
      expect(query.access.rule).toEqual({ kind: 'permissions', allOf: ['ordering.order.view'] });
    }
  });

  it('reads each id once in a read-only unit, and nothing for an empty request', async () => {
    expect(await ask({ orderIds: [ORDER, ORDER], sellerOrderIds: [] })).toEqual(
      ok({ orders: new Map([[ORDER, 'MP-7K3D-9QXA']]), sellerOrders: new Map() }),
    );
    expect(reads).toEqual([[[ORDER], []]]);
    expect(unit.units).toEqual([{ market: code, options: { readOnly: true } }]);
    expect(await ask({ orderIds: [], sellerOrderIds: [] })).toEqual(
      ok({ orders: new Map(), sellerOrders: new Map() }),
    );
    expect(reads).toHaveLength(1);
  });

  it('refuses a bad id or too many before it reads', async () => {
    const many = (count: number) => Array.from({ length: count }, (_, n) => id<'Order'>(n + 1));
    for (const request of [
      { orderIds: ['nope'], sellerOrderIds: [] },
      { orderIds: [], sellerOrderIds: [7] },
      { orderIds: many(MAX_ORDER_LABELS + 1), sellerOrderIds: [] },
      { orderIds: [] },
      null,
    ]) {
      expect(await ask(request)).toEqual(err({ code: 'validation.failed' }));
    }
    expect(reads).toEqual([]);
    expect(await ask({ orderIds: many(MAX_ORDER_LABELS), sellerOrderIds: [] })).toMatchObject({
      ok: true,
    });
  });

  it('reads a reference as people type it, and refuses what cannot be one', async () => {
    for (const typed of ['mp 7k3d 9qxa', '7K3D-9QXA', 'MP-7K3D-9QXA-2']) {
      expect(await find(typed)).toEqual(ok(ORDER));
    }
    expect(reads).toEqual([
      [{ code: '7K3D9QXA', position: null }],
      [{ code: '7K3D9QXA', position: null }],
      [{ code: '7K3D9QXA', position: 2 }],
    ]);
    for (const typed of ['Kitchens!', 'MP-UUUU-UUUU', '', null]) {
      expect(await find(typed)).toEqual(err({ code: 'validation.failed' }));
    }
    expect(reads).toHaveLength(3);
  });

  it('answers a platform admin with the key only', async () => {
    const system = testCallContext(market, 'system', 'order-labels-system');
    for (const context of [contextOf('seller'), contextOf('customer'), system]) {
      expect(await ask({ orderIds: [ORDER], sellerOrderIds: [] }, context)).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(await find('MP-7K3D-9QXA', context)).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
    }
    allowed = false;
    expect(await find('MP-7K3D-9QXA')).toMatchObject({ ok: false });
    expect(reads).toEqual([]);
  });
});
