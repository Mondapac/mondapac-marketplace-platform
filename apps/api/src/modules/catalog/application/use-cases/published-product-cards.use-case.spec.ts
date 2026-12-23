import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork, UnitOfWorkOptions } from '../../../../platform/unit-of-work/unit-of-work';
import { MAX_FACADE_BATCH } from '../../contracts/catalog.facade';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import { PublishedProductCardsQuery } from './published-product-cards.use-case';

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const product = (n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<'Product'>;

describe.each(TEST_MARKETS)('publishedProductCards in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const context: CallContext = testCallContext(market, 'anonymous', 'cards-anon-0001');
  const reads: unknown[] = [];
  const query = new PublishedProductCardsQuery(createUseCaseGate(markets, null), {
    unitOfWork: {
      run: <T, E>(
        _m: MarketContext,
        work: () => Promise<Result<T, E>>,
        options?: UnitOfWorkOptions,
      ) => {
        expect(options).toEqual({ readOnly: true });
        return work();
      },
    } as unknown as UnitOfWork,
    productCardsReader: {
      read: (readMarket, ids, locales) => {
        reads.push({ market: readMarket.marketId, ids, locales });
        return Promise.resolve(new Map());
      },
    },
    policy: {
      locales: () => ({ default: 'en', supported: ['en', 'fa'] }),
    } as unknown as CatalogMarketPolicy,
  });
  beforeEach(() => {
    reads.length = 0;
  });

  it('reads each product once, in the language the Market has, else its default', async () => {
    const productIds = [product(1), product(2), product(1)];
    for (const locale of ['fa', 'xx', undefined]) {
      expect((await query.execute(context, { productIds, locale })).ok).toBe(true);
    }
    expect(reads).toEqual(
      ['fa', 'en', 'en'].map((requested) => ({
        market: code,
        ids: [product(1), product(2)],
        locales: { requested, fallback: 'en' },
      })),
    );
  });

  it('refuses a bad or too long request before any read, and reads nothing for none', async () => {
    const many = Array.from({ length: MAX_FACADE_BATCH + 1 }, (_, n) => product(n));
    expect(await query.execute(context, { productIds: many })).toMatchObject({
      error: { code: 'batch.too-large' },
    });
    expect(await query.execute(context, { productIds: ['x'] })).toMatchObject({
      error: { code: 'validation.failed' },
    });
    expect((await query.execute(context, { productIds: [] })).ok).toBe(true);
    expect(reads).toEqual([]);
  });
});
