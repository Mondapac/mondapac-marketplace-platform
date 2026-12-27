import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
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
import {
  AdminAccountSettled,
  type AdminAccountSettledDependencies,
} from './admin-account-settled.use-case';

// Who may ask for something that another admin approves (coupons above a limit).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const NOW = Temporal.Instant.from('2026-12-27T09:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const [CALLER, ASKED] = [id<'Account'>(1), id<'Account'>(2)];

describe.each(TEST_MARKETS)('an admin account that counts as a requester in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const EDGE = NOW.subtract({ hours: 72 });
  const read = (
    since: Temporal.Instant | null | 'down',
    population: 'admin' | 'seller' = 'admin',
  ) => {
    const deps = {
      unitOfWork: new FakeUnitOfWork(),
      assignments: {
        activePlatformHolderSince: (_market: unknown, accountId: string) =>
          since === 'down'
            ? Promise.reject(new Error('store down'))
            : Promise.resolve(accountId === ASKED ? since : null),
      },
      clock: new FixedClock(NOW),
    } as unknown as AdminAccountSettledDependencies;
    const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
    return new AdminAccountSettled(gate, deps).execute(
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population,
          accountId: CALLER,
          sessionId: id<'Session'>(0x61),
          sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
        }),
        'admin-settled-abcdef',
      ),
      { accountId: ASKED },
    );
  };

  // The account and the role are read by the store: test/db/admin-roles.db-spec.ts.
  it('has been one for 72 hours', async () => {
    expect(await read(EDGE)).toEqual(ok(true));
    expect(await read(EDGE.add({ seconds: 1 }))).toEqual(ok(false));
    expect(await read(null)).toEqual(ok(false));
  });

  it('is unknown when the store fails, and told to an admin only', async () => {
    expect(await read('down')).toEqual(err({ code: 'access.unavailable' }));
    expect(await read(EDGE, 'seller')).toEqual(err({ code: 'access.denied' }));
  });
});
