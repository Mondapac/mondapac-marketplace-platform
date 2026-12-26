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
  SettledPlatformAdmins,
  type SettledPlatformAdminsDependencies,
} from './settled-platform-admins.use-case';

// Who counts where two admins must agree (ADR-0073 decision 10.2; tax section PR 1.1).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const NOW = Temporal.Instant.from('2026-12-26T09:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const [OLD, EDGE, NEW, NO_FACTOR, MOVED] = [1, 2, 3, 4, 5].map((n) => id<'Account'>(n)) as unknown as readonly [Id<'Account'>, Id<'Account'>, Id<'Account'>, Id<'Account'>, Id<'Account'>];
const PLATFORM = id<'Role'>(0xc0);

describe.each(TEST_MARKETS)('the admins who count as one of two in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const hoursAgo = (hours: number) => NOW.subtract({ hours });
  const held = new Map([
    [OLD, { roleId: PLATFORM, assignedAt: hoursAgo(1000) }],
    [EDGE, { roleId: PLATFORM, assignedAt: hoursAgo(72) }],
    [NEW, { roleId: PLATFORM, assignedAt: hoursAgo(72).add({ seconds: 1 }) }],
    [NO_FACTOR, { roleId: PLATFORM, assignedAt: hoursAgo(1000) }],
    [MOVED, { roleId: id<'Role'>(0xc1), assignedAt: hoursAgo(1000) }],
  ]);
  let role: object | null;
  let down: boolean;
  const deps = {
    unitOfWork: new FakeUnitOfWork(),
    roles: {
      findSystemRole: (_market: unknown, scope: string) =>
        Promise.resolve(scope === 'platform' ? role : null),
    },
    assignments: {
      activeHoldersOf: () =>
        down ? Promise.reject(new Error('store down')) : Promise.resolve([...held.keys()]),
      findByAccount: (_market: unknown, accountId: Id<'Account'>) =>
        Promise.resolve({ state: held.get(accountId) }),
    },
    factors: {
      activeAmong: (_market: unknown, asked: readonly Id<'Account'>[]) =>
        Promise.resolve(new Set(asked.filter((one) => one !== NO_FACTOR))),
    },
    clock: new FixedClock(NOW),
  } as unknown as SettledPlatformAdminsDependencies;
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const read = (population: 'admin' | 'seller' = 'admin') =>
    new SettledPlatformAdmins(gate, deps).execute(
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population,
          accountId: OLD,
          sessionId: id<'Session'>(0x61),
          sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
        }),
        'settled-admins-abcd',
      ),
      {},
    );

  beforeEach(() => {
    role = { state: { id: PLATFORM } };
    down = false;
  });

  it('are Platform Administrators with a second factor who held the role for 72 hours', async () => {
    expect(await read()).toEqual(ok([OLD, EDGE]));
  });

  it('are nobody without the role, and unknown when the store fails', async () => {
    role = null;
    expect(await read()).toEqual(ok([]));
    role = { state: { id: PLATFORM } };
    down = true;
    expect(await read()).toEqual(err({ code: 'access.unavailable' }));
  });

  it('are told to an admin only', async () => {
    expect(await read('seller')).toEqual(err({ code: 'access.denied' }));
  });
});
