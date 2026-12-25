import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { StoredActivityRequest } from '../ports/seller-activity-request.repository';
import { RequestedBusinessActivitiesOwn } from './requested-business-activities-own.use-case';

// The activities a seller asked for at sign-up, read by the catalog's picker while it drafts
// (ADR-0071 decision 2, point 6), on both Market fixtures.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
const unitOfWork = {
  run: (_market: MarketContext, work: () => unknown) => work(),
} as unknown as UnitOfWork;
const ids = new SequenceIdGenerator(new FixedClock(Temporal.Instant.from('2026-12-25T00:00:00Z')));

describe.each(['AU', 'ZZ'])('sellers.requested-business-activities-own in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const sellerId = ids.next<'Seller'>();
  const [main, extra] = [ids.next<'BusinessActivity'>(), ids.next<'BusinessActivity'>()];
  const as = (population: 'seller' | 'admin', id: Id<'Seller'> | null) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: id,
      }),
    );
  const reading = (
    find: (market: MarketContext, sellerId: Id<'Seller'>) => Promise<StoredActivityRequest | null>,
  ) => new RequestedBusinessActivitiesOwn(gate, { unitOfWork, activityRequests: { find } });

  it("answers the acting seller's own request, the main activity first, and nothing before one", async () => {
    const useCase = reading((asked, id) =>
      Promise.resolve(
        asked.marketId === market.marketId && id === sellerId
          ? {
              mainActivityId: main,
              extraActivityIds: [extra],
              requestedAt: Temporal.Instant.from('2026-12-25T00:00:00Z'),
            }
          : null,
      ),
    );
    expect(await useCase.execute(as('seller', sellerId), {})).toEqual(ok([main, extra]));
    expect(await useCase.execute(as('seller', ids.next<'Seller'>()), {})).toEqual(ok([]));
  });

  it('refuses an admin, and answers unavailable on a fault', async () => {
    const failing = reading(() => Promise.reject(new Error('down')));
    expect(await failing.execute(as('admin', null), {})).toMatchObject({ ok: false });
    expect(await failing.execute(as('seller', sellerId), {})).toEqual({
      ok: false,
      error: { code: 'sellers.unavailable' },
    });
  });
});
