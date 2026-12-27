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
  const LATE = EDGE.add({ seconds: 1 });
  const base = {
    population: 'admin',
    status: 'active',
    isEmailVerified: true,
    enabledAt: null as Temporal.Instant | null,
    assignedAt: EDGE as Temporal.Instant | null,
    scope: 'platform',
  };
  const read = (change: Partial<typeof base> | null, population: 'admin' | 'seller' = 'admin') => {
    const row = { ...base, ...change };
    const deps = {
      unitOfWork: new FakeUnitOfWork(),
      accounts: {
        findById: (_market: unknown, accountId: string) => {
          if (change === null) return Promise.reject(new Error('store down'));
          const { status, isEmailVerified, enabledAt } = row;
          const state = { population: row.population, status };
          return Promise.resolve(
            accountId === ASKED ? { state, isEmailVerified, enabledAt } : null,
          );
        },
      },
      assignments: {
        findByAccount: () =>
          Promise.resolve(
            row.assignedAt === null
              ? null
              : { state: { assignedAt: row.assignedAt, roleId: id<'Role'>(0xc0) } },
          ),
      },
      roles: { findById: () => Promise.resolve({ state: { scope: row.scope } }) },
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

  it('has held any platform role for 72 hours since it was last enabled', async () => {
    expect(await read({})).toEqual(ok(true));
    expect(await read({ enabledAt: EDGE })).toEqual(ok(true));
    expect(await read({ enabledAt: LATE })).toEqual(ok(false));
    expect(await read({ assignedAt: LATE })).toEqual(ok(false));
  });

  it.each([
    { status: 'disabled' },
    { isEmailVerified: false },
    { population: 'seller' },
    { assignedAt: null },
    { scope: 'seller' },
  ])('is none with %j', async (change) => {
    expect(await read(change)).toEqual(ok(false));
  });

  it('is unknown when the store fails, and told to an admin only', async () => {
    expect(await read(null)).toEqual(err({ code: 'access.unavailable' }));
    expect(await read({}, 'seller')).toEqual(err({ code: 'access.denied' }));
  });
});
