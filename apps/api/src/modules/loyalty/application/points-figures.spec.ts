import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { MembershipsFacade } from '../../memberships';
import { ConfigLoyaltyPolicy } from '../infrastructure/config-loyalty-policy';
import { FacadeProgramPeers } from '../infrastructure/facade-program-peers';
import { LateBoundProgramPeers } from '../infrastructure/late-bound-program-peers';
import type { MembersDependencies } from './members-dependencies';
import { LEVELS_MAX_MEMBERS, pointsFigures } from './points-figures-flow';
import type { ProgramPeers } from './ports/program-peers';
import type { ProgramSettings } from './ports/loyalty-policy';
import { InMemoryCorrections } from './testing/in-memory-corrections';
import { ViewPointsFigures } from './use-cases/view-points-figures.use-case';

// The figures of the points program for Analytics (marketing plan PR 6.9). The sums and counts run on
// the database: test/db/loyalty-members.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-03-10T09:00:00Z');
const uuid = <K extends string>(n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<K>;

describe.each(['AU', 'ZZ'])('the figures of the points program in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const own = new ConfigLoyaltyPolicy(markets, new FakeTaxTopics()).program(market)!;
  const caller = (population: 'admin' | 'customer') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: uuid<'Account'>(0xad),
        sessionId: uuid<'Session'>(0xb1),
        sellerId: null,
      }),
    );
  const admin = caller('admin');
  const LEVELS = [{ programId: 'c1', programName: 'Club', name: 'Gold', members: 2 }];
  const ids = [uuid<'Account'>(1), uuid<'Account'>(2)];

  let settings: ProgramSettings | null;
  let switchedOn: boolean;
  let members: number;
  let asked: unknown[];
  let deps: MembersDependencies;
  beforeEach(() => {
    settings = { ...own, enabled: true, lossNoticeOn: true };
    [switchedOn, members, asked] = [true, 2, []];
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      policy: { program: () => settings, taxConfirmed: () => Promise.resolve(true) },
      clock: new FixedClock(T0),
      corrections: new InMemoryCorrections(),
      programs: {
        name: () => Promise.resolve({ name: 'Points' }),
        scheduled: () => Promise.resolve(null),
        inForce: () => Promise.resolve({ rewards: [{ on: true, benefit: {} }], expiryMonths: 12 }),
      },
      redemptions: { switchState: () => Promise.resolve({ on: switchedOn }) },
      members: {
        totals: () => Promise.resolve({ usable: 90n, short: -5n, pending: 7n, held: 10n }),
        moved: () => Promise.resolve({ given: 200n, used: 80n }),
        movers: (_market: unknown, kind: string) => Promise.resolve(kind === 'SPEND' ? 6 : 9),
        count: (_market: unknown, { view }: { view: string }) =>
          Promise.resolve({ all: members, usable: 11, waiting: 3 }[view]),
        ending: () => Promise.resolve({ points: 40n, buyers: 1 }),
        memberIds: () => Promise.resolve(ids),
      },
      peers: {
        memberLevels: (context: unknown, of: unknown) => {
          asked.push({ context, of });
          return Promise.resolve(LEVELS);
        },
      },
    } as unknown as MembersDependencies;
  });
  const read = (context = admin) =>
    pointsFigures(deps, context, { from: T0.subtract({ hours: 24 }), to: T0 });

  it('needs the key of the points report', () => {
    expect(ViewPointsFigures.access.rule).toEqual({
      kind: 'permissions',
      allOf: ['loyalty.program.view'],
    });
  });

  it('tells each sum with its buyers, and asks the club as the caller', async () => {
    expect(await read()).toEqual({
      ok: true,
      value: {
        open: true,
        name: 'Points',
        currency: own.currency,
        given: { points: 200n, buyers: 9 },
        used: { points: 80n, buyers: 6 },
        owed: { points: 100n, buyers: 11, minor: null, passed: null },
        pending: { points: 7n, buyers: 3 },
        ending: { points: 40n, buyers: 1, days: 30 },
        members: 2,
        levels: LEVELS,
      },
    });
    expect(asked).toEqual([{ context: admin, of: ids }]);
  });

  it('has nothing that ends while no points end, and still answers when closed', async () => {
    switchedOn = false;
    expect(await read()).toMatchObject({ value: { open: true, ending: null } });
    settings = { ...settings!, enabled: false };
    expect(await read()).toMatchObject({ value: { open: false, ending: null, members: 2 } });
    settings = null;
    expect(await read()).toEqual({ ok: true, value: null });
  });

  it('does not ask for the levels of nobody, or of too many', async () => {
    members = LEVELS_MAX_MEMBERS + 1;
    expect(await read()).toMatchObject({ value: { members, levels: null } });
    expect(asked).toEqual([]);
  });

  it('refuses anyone but an admin', async () => {
    const actingAs = { ...admin, actor: { ...admin.actor, actingAs: { sellerId: uuid(9) } } };
    for (const context of [caller('customer'), actingAs as typeof admin]) {
      expect(await read(context)).toMatchObject({ error: { code: 'access.denied' } });
    }
  });

  it('has no levels when the club refuses, fails or is not there', async () => {
    const levelsBy = async (adminBuyerCounts: () => Promise<unknown>) =>
      new FacadeProgramPeers(
        { adminBuyerCounts } as unknown as MembershipsFacade,
        {} as never,
        {} as never,
        {} as never,
      ).memberLevels(admin, ids);
    expect(await levelsBy(() => Promise.resolve({ ok: true, value: LEVELS }))).toEqual(LEVELS);
    expect(await levelsBy(() => Promise.resolve({ ok: false, error: {} }))).toBeNull();
    expect(await levelsBy(() => Promise.reject(new Error('boom')))).toBeNull();
    const late = new LateBoundProgramPeers();
    expect(await late.memberLevels(admin, ids)).toBeNull();
    late.bind({ memberLevels: () => Promise.resolve(LEVELS) } as unknown as ProgramPeers);
    expect(await late.memberLevels(admin, ids)).toEqual(LEVELS);
  });
});
