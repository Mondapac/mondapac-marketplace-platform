import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { ProgramVersion } from '../domain/program-terms';
import { ConfigLoyaltyPolicy } from '../infrastructure/config-loyalty-policy';
import type { ChangeNoticeDependencies } from './change-notice-flow';
import { InMemoryPrograms } from './testing/in-memory-programs';
import { CheckChangePending } from './use-cases/check-change-pending.use-case';
import { ListBuyersWithPoints } from './use-cases/list-buyers-with-points.use-case';
import { ReadChangeNotice } from './use-cases/read-change-notice.use-case';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';

// What loyalty tells notifications about a change that waits to start, in both Market fixtures.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-03-01T09:00:00Z');
const DENIED = err({ code: 'access.denied' });

describe.each(['AU', 'ZZ'])('the notice of a change of the points program in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const { defaultCurrency: currency, timezone } = markets.get(market.marketId);
  const system = testCallContext(market, 'system');
  const customer = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'customer',
      accountId: '01990000-0000-7000-8000-00000000a001' as Id<'Account'>,
      sessionId: '01990000-0000-7000-8000-00000000a002' as Id<'Session'>,
      sellerId: null,
    }),
  );
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const START = T0.add({ hours: 60 * 24 });
  const NAMES = new Map([['gold', 'Gold']]);
  let clock: FixedClock;
  let programs: InMemoryPrograms;
  let planNames: ReadonlyMap<string, { name: string; known: boolean }> | null;
  let deps: ChangeNoticeDependencies;
  const asked: unknown[] = [];

  const version = (over: Partial<ProgramVersion>): ProgramVersion => ({
    version: 1,
    currency,
    effectiveFrom: T0,
    rows: [{ fromMinor: 0n, on: true, base: 100, plans: new Map() }],
    rewards: [],
    expiryMonths: 12,
    activities: null,
    worse: false,
    publishedAt: T0,
    publishedBy: 'admin' as Id<'Account'>,
    cancelledAt: null,
    ...over,
  });
  const read = () => new ReadChangeNotice(gate, deps).execute(system, {});
  const pending = (asks: number) =>
    new CheckChangePending(gate, deps).execute(system, { version: asks });

  beforeEach(() => {
    clock = new FixedClock(T0);
    programs = new InMemoryPrograms();
    programs.names.push({
      version: 1,
      name: 'Mondapoint',
      setAt: T0,
      setBy: 'admin' as Id<'Account'>,
    });
    programs.versions.push(
      version({}),
      version({ version: 2, effectiveFrom: START, worse: true, expiryMonths: 9 }),
    );
    planNames = new Map([['gold', { name: 'Gold', known: true }]]);
    asked.length = 0;
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      programs,
      points: {
        holders: (_market, after, limit) => {
          asked.push([after, limit]);
          return Promise.resolve(['a' as Id<'Account'>]);
        },
      },
      peers: { planNames: () => Promise.resolve(planNames) },
      policy: new ConfigLoyaltyPolicy(markets, new FakeTaxTopics()),
      clock,
    };
  });

  it('gives a loss that waits, with the name, the zone, the money and the plans', async () => {
    expect(await read()).toEqual(
      ok({
        version: 2,
        startsAt: START,
        timeZone: timezone,
        currency,
        pointsName: 'Mondapoint',
        changes: [{ kind: 'LIFE', before: 12, after: 9 }],
        planNames: NAMES,
      }),
    );
    expect(await pending(2)).toEqual(ok(true));
    expect(await pending(1)).toEqual(ok(false));
  });

  it('gives nothing once the change is cancelled or has started, or takes nothing away', async () => {
    const [first, loss] = programs.versions as [ProgramVersion, ProgramVersion];
    programs.versions.splice(1, 1, { ...loss, cancelledAt: T0 });
    expect(await read()).toEqual(ok(null));
    expect(await pending(2)).toEqual(ok(false));
    programs.versions.splice(1, 1, { ...loss, worse: false });
    expect(await read()).toEqual(ok(null));
    programs.versions.splice(0, 2, first, loss);
    clock.set(START);
    expect(await read()).toEqual(ok(null));
    expect(await pending(2)).toEqual(ok(false));
  });

  it('says nothing of the rate of a plan that buyers do not know yet', async () => {
    const [first, loss] = programs.versions as [ProgramVersion, ProgramVersion];
    const rows = (base: number, secret: number) => [
      {
        fromMinor: 0n,
        on: true,
        base,
        plans: new Map([
          ['gold', 200],
          ['secret', secret],
        ]),
      },
    ];
    planNames = new Map([
      ['gold', { name: 'Gold', known: true }],
      ['secret', { name: 'Secret', known: false }],
    ]);
    programs.versions.splice(
      0,
      2,
      { ...first, rows: rows(100, 200) },
      {
        ...loss,
        expiryMonths: 12,
        rows: rows(50, 100),
      },
    );
    expect(await read()).toMatchObject({
      value: { changes: [{ planId: null, otherPlanIds: ['gold'] }] },
    });
    programs.versions.splice(1, 1, { ...loss, expiryMonths: 12, rows: rows(100, 100) });
    expect(await read()).toEqual(ok(null));
  });

  it('says so when the plans cannot be read, so that no mail leaves without their names', async () => {
    planNames = null;
    expect(await read()).toEqual(err({ code: 'loyalty.unavailable' }));
  });

  it('pages the buyers with points, 500 at most', async () => {
    const list = new ListBuyersWithPoints(gate, deps);
    const after = 'x' as Id<'Account'>;
    expect(await list.execute(system, { after, limit: 9999 })).toEqual(ok(['a']));
    expect(asked).toEqual([[after, 500]]);
  });

  it('is for the system only', async () => {
    expect(await new ReadChangeNotice(gate, deps).execute(customer, {})).toEqual(DENIED);
    expect(await new CheckChangePending(gate, deps).execute(customer, { version: 2 })).toEqual(
      DENIED,
    );
    expect(
      await new ListBuyersWithPoints(gate, deps).execute(customer, { after: null, limit: 1 }),
    ).toEqual(DENIED);
  });
});
