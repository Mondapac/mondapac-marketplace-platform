import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { MAX_BOUGHT_TOGETHER, MAX_PRODUCTS_BOUGHT_TOGETHER } from '../contracts';
import type { SalesExclusions, SalesOrder } from '../domain/offer-sales-ranks';
import { BOUGHT_TOGETHER_MAX_PARTNERS_STORED } from '../domain/offer-pairs-limits';
import {
  PRODUCT_PAIR_MIN_BUYERS,
  ProductPairCounter,
  countedProducts,
  type ProductPairRow,
} from '../domain/product-pairs';
import type { PaidOrderPage } from './ports/offer-sales-ranks.store';
import type { ProductPairStore } from './ports/product-pairs.store';
import { RebuildProductPairs } from './use-cases/rebuild-product-pairs.use-case';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';

const none: SalesExclusions = { staffAccounts: new Set(), sellerTies: new Map() };
const order = (
  accountId: string,
  offers: readonly string[],
  sellerId = 'seller-1',
): SalesOrder => ({
  accountId,
  confirmedAtMs: 0,
  lines: offers.map((offerId) => ({ offerId, sellerId })),
});

describe('product pairs (related products phase 1)', () => {
  it('keeps the threshold at 3 and the stored partners equal to the read cap', () => {
    expect(PRODUCT_PAIR_MIN_BUYERS).toBe(3);
    expect(MAX_PRODUCTS_BOUGHT_TOGETHER).toBe(BOUGHT_TOGETHER_MAX_PARTNERS_STORED);
    expect(MAX_PRODUCTS_BOUGHT_TOGETHER).toBe(MAX_BOUGHT_TOGETHER);
  });

  it("maps lines to products once each, leaving out a tied seller's lines and staff orders", () => {
    const productOf = new Map([
      ['o1', 'p'],
      ['o2', 'p'],
      ['o3', 'q'],
    ]);
    expect(countedProducts(order('a', ['o1', 'o2', 'o3', 'unknown']), none, productOf)).toEqual([
      'p',
      'q',
    ]);
    const exclusions: SalesExclusions = {
      staffAccounts: new Set(['staff']),
      sellerTies: new Map([['owner', new Set(['seller-1'])]]),
    };
    expect(countedProducts(order('staff', ['o1', 'o3']), exclusions, productOf)).toBe('excluded');
    expect(countedProducts(order('owner', ['o1', 'o3']), exclusions, productOf)).toBe('excluded');
    const mixed: SalesOrder = {
      accountId: 'owner',
      confirmedAtMs: 0,
      lines: [
        { offerId: 'o1', sellerId: 'seller-1' },
        { offerId: 'o3', sellerId: 'seller-2' },
      ],
    };
    expect(countedProducts(mixed, exclusions, productOf)).toEqual(['q']);
    expect(countedProducts(order('a', []), none, productOf)).toEqual([]);
  });

  it('counts distinct buyers per product pair, both directions, top 24 partners each', () => {
    const counter = new ProductPairCounter();
    for (const buyer of ['a', 'b', 'c']) counter.add(buyer, ['p', 'q']);
    for (let i = 0; i < 5; i++) counter.add('d', ['p', 'r']);
    counter.add('e', ['p', 'r']);
    const rows = counter.rows();
    const sorted = (list: ProductPairRow[]) =>
      [...list].sort((x, y) => x.productId.localeCompare(y.productId));
    expect(sorted(rows)).toEqual([
      { productId: 'p', pairedProductId: 'q', buyers: 3 },
      { productId: 'q', pairedProductId: 'p', buyers: 3 },
    ]);

    const wide = new ProductPairCounter();
    const partners = Array.from({ length: 30 }, (_, i) => `x${String(i).padStart(2, '0')}`);
    for (const partner of partners)
      for (const buyer of ['a', 'b', 'c']) wide.add(buyer, ['hub', partner]);
    const ofHub = wide.rows().filter((row) => row.productId === 'hub');
    expect(ofHub).toHaveLength(24);
    expect(ofHub.map((row) => row.pairedProductId)).toEqual(partners.slice(0, 24));
  });

  it('refuses at the ceiling', () => {
    const counter = new ProductPairCounter(2);
    expect(counter.add('a', ['p', 'q'])).toBe('counted');
    expect(counter.add('a', ['p', 'r'])).toBe('ceiling');
  });
});

describe.each(['AU', 'ZZ'] as const)('rebuild product pairs in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const unitOfWork = new FakeUnitOfWork();
  const clock = new FixedClock(Temporal.Instant.from('2026-12-22T03:00:00Z'));

  const setup = (pages: PaidOrderPage[], fail?: 'catalog' | 'identity') => {
    const stored: ProductPairRow[][] = [];
    const asked: string[][] = [];
    const pairs: ProductPairStore = {
      replacePairs: (_m, rows) => {
        stored.push([...rows]);
        return Promise.resolve(rows.length);
      },
      partnersOf: () => Promise.resolve([]),
    };
    let page = 0;
    const rebuild = new RebuildProductPairs(gate, {
      unitOfWork,
      orders: { paidOrders: () => Promise.resolve(pages[page++]!) },
      pairs,
      staffTies: {
        tiedAccounts: () =>
          fail === 'identity'
            ? Promise.reject(new Error('identity down'))
            : Promise.resolve([{ accountId: 'staff', sellerId: null }]),
      },
      products: {
        productsOf: (_c: CallContext, offerIds: readonly Id<'Offer'>[]) => {
          if (fail === 'catalog') return Promise.reject(new Error('catalog down'));
          asked.push([...offerIds]);
          return Promise.resolve(
            new Map(
              offerIds
                .filter((id) => id !== 'gone')
                .map((id) => [id, `product-of-${id.slice(0, 1)}` as Id<'Product'>]),
            ),
          );
        },
      },
      clock,
    });
    return { rebuild, stored, asked };
  };

  it('asks catalog for each Offer once per run and counts across pages', async () => {
    const cursor = { confirmedAt: clock.now(), orderId: 'x' };
    const { rebuild, stored, asked } = setup([
      { orders: [order('a', ['p1', 'q1']), order('b', ['p2', 'q1'])], next: cursor },
      {
        orders: [order('c', ['p1', 'q1', 'gone']), order('staff', ['p1', 'q1'])],
        next: null,
      },
    ]);
    const result = await rebuild.execute(testCallContext(market, 'system', 'pairs-unit-abc'), {});
    expect(result).toEqual(ok({ rows: 2, orders: 4, excludedOrders: 1, skippedLargeOrders: 0 }));
    expect(asked).toEqual([['p1', 'q1', 'p2'], ['gone']]);
    expect(stored[0]).toEqual(
      expect.arrayContaining([
        { productId: 'product-of-p', pairedProductId: 'product-of-q', buyers: 3 },
        { productId: 'product-of-q', pairedProductId: 'product-of-p', buyers: 3 },
      ]),
    );
  });

  it('fails without replacing the table when catalog or identity fails', async () => {
    for (const fail of ['catalog', 'identity'] as const) {
      const { rebuild, stored } = setup([{ orders: [order('a', ['p1', 'q1'])], next: null }], fail);
      await expect(
        rebuild.execute(testCallContext(market, 'system', 'pairs-unit-abc'), {}),
      ).rejects.toThrow();
      expect(stored).toEqual([]);
    }
  });

  it('is refused for a request actor', async () => {
    const { rebuild } = setup([{ orders: [], next: null }]);
    const result = await rebuild.execute(
      testCallContext(market, 'anonymous', 'pairs-unit-abc'),
      {},
    );
    expect(result).toMatchObject({ ok: false, error: { code: 'access.denied' } });
  });
});
