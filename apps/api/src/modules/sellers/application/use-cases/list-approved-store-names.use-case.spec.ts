import { ok } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { MAX_BULK_SELLER_IDS } from '../../contracts/sellers.facade';
import {
  SellersFacadeImplementation,
  type SellersFacadeUseCases,
} from '../../presentation/sellers.facade';
import { InMemoryStoreProfiles } from '../testing/in-memory-store-profiles';
import { ListApprovedStoreNames } from './list-approved-store-names.use-case';

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, null);
const unitOfWork: UnitOfWork = {
  run<T, E>(_market: MarketContext, work: () => Promise<Result<T, E>>) {
    return work();
  },
  runOnce: () => Promise.reject(new Error('not used')),
};
const seller = (n: number) =>
  `01990000-0000-7000-8000-${String(n).padStart(12, '0')}` as Id<'Seller'>;
const unavailable = { ok: false, error: { code: 'sellers.unavailable' } };

describe.each(TEST_MARKET_IDS)('ListApprovedStoreNames in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(
    TEST_MARKET_IDS.find((one) => one !== code)!,
    'default',
  );
  const as = (population: 'admin' | 'seller' | 'customer') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: seller(0xa1) as string as Id<'Account'>,
        sessionId: seller(0x61) as string as Id<'Session'>,
        sellerId: population === 'seller' ? seller(1) : null,
      }),
    );
  let profiles: InMemoryStoreProfiles;
  let list: ListApprovedStoreNames;

  beforeEach(() => {
    profiles = new InMemoryStoreProfiles();
    list = new ListApprovedStoreNames(gate, { unitOfWork, storeProfiles: profiles });
  });

  it('answers every approved public name of the Market, and nothing else', async () => {
    profiles.put(market, seller(1), { publicStoreName: 'Corner Butcher' });
    profiles.put(market, seller(2), { publicStoreName: 'Draft Store', approved: false });
    profiles.put(other, seller(3), { publicStoreName: 'Far Away' });
    expect(await list.execute(as('admin'), {})).toEqual(
      ok(new Map([[seller(1), 'Corner Butcher']])),
    );
  });

  it('is reached by an admin only', async () => {
    const facade = new SellersFacadeImplementation({
      approvedStoreNames: list,
    } as unknown as SellersFacadeUseCases);
    for (const context of [as('seller'), as('customer'), testCallContext(market, 'anonymous')]) {
      expect(await facade.approvedStoreNames(context)).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
    }
    expect((await facade.approvedStoreNames(as('admin'))).ok).toBe(true);
  });

  it('never answers a cut list, and never reads a failure as empty', async () => {
    for (let n = 0; n <= MAX_BULK_SELLER_IDS; n++) {
      profiles.put(market, seller(n), { publicStoreName: `Store ${n}` });
    }
    expect(await list.execute(as('admin'), {})).toEqual(unavailable);
    profiles.failReads = true;
    expect(await list.execute(as('admin'), {})).toEqual(unavailable);
  });
});
