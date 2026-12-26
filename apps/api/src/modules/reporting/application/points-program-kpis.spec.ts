import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import type { LoyaltyReportFacade, PointsFigures } from '../../loyalty';
import { windowOf } from '../domain/period';
import { RegistryMarketZone } from '../infrastructure/registry-market-zone';
import { ViewMarketplacePointsProgram } from './use-cases/view-marketplace-points-program.use-case';

// The points program on Analytics > Marketing (marketing plan PR 6.9) on both Market fixtures: three
// keys, loyalty asked as the caller over the Market's days, and the points of 1 to 4 buyers held back.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};

describe.each(TEST_MARKETS)('the points program in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const zone = new RegistryMarketZone(markets);
  const currency = zone.currencyOf(market);
  const checked: unknown[] = [];
  const gate = createUseCaseGate(markets, {
    check: (_context, declaration) => {
      checked.push(declaration.rule);
      return Promise.resolve({ allowed: true as const });
    },
  });
  const person = (population: 'admin' | 'seller') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id(0xa1),
        sessionId: id(0x10a1),
        sellerId: population === 'seller' ? id(0x5e11) : null,
      }),
    );
  const admin = person('admin');
  const LEVELS = [
    { programId: 'c1', programName: 'Club', name: 'Bronze', members: 12 },
    { programId: 'c1', programName: 'Club', name: 'Gold', members: 3 },
  ];
  const FIGURES: PointsFigures = {
    open: true,
    name: 'Mondapoint',
    currency,
    given: { points: 9_620n, buyers: 20 },
    used: { points: 4_200n, buyers: 8 },
    owed: { points: 31_840n, buyers: 17, minor: 31_840n, passed: false },
    pending: { points: 1_890n, buyers: 6 },
    ending: { points: 520n, buyers: 5, days: 30 },
    members: 20,
    levels: LEVELS,
  };
  const NONE = { points: 0n, buyers: 0 };

  let answer: () => ReturnType<LoyaltyReportFacade['pointsFigures']>;
  let asked: unknown[];
  beforeEach(() => {
    checked.length = 0;
    asked = [];
    answer = () => Promise.resolve(ok(FIGURES));
  });

  const view = (context: CallContext = admin) =>
    new ViewMarketplacePointsProgram(gate, {
      loyalty: {
        pointsFigures: (caller, window) => {
          asked.push({ caller, window });
          return answer();
        },
      },
      zone,
      clock: new FixedClock(Temporal.Instant.from('2026-11-22T01:00:00Z')),
    }).execute(context, { period: '7d' });
  const points = async (over: Partial<PointsFigures> = {}) => {
    answer = () => Promise.resolve(ok({ ...FIGURES, ...over }));
    const out = await view();
    if (!out.ok) throw new Error(out.error.code);
    return out.value.points;
  };

  it('needs the key of the points report beside the two of the page, and an admin', async () => {
    const actingAs = {
      ...admin,
      actor: { ...admin.actor, actingAs: { sellerId: id(0x5e12) } },
    } as unknown as CallContext;
    for (const other of [person('seller'), actingAs]) {
      expect(await view(other)).toEqual(err({ code: 'access.denied' }));
    }
    expect(asked).toEqual([]);
    expect(checked.slice(0, 1)).toEqual([
      {
        kind: 'permissions',
        allOf: [
          'commission-payouts.settlement.view',
          'promotions.promotion.manage',
          'loyalty.program.view',
        ],
      },
    ]);
  });

  it('gives the figures of loyalty, asked as the caller over the days of the period', async () => {
    const out = await view();
    if (!out.ok) throw new Error(out.error.code);
    const { current } = out.value.period;
    expect(asked).toEqual([{ caller: admin, window: windowOf(current, zone.zoneOf(market)) }]);
    expect(out.value).toMatchObject({
      currency,
      points: {
        status: 'available',
        name: 'Mondapoint',
        open: true,
        given: 9_620n,
        used: 4_200n,
        usedBp: 4366,
        owed: { points: 31_840n, amount: 31_840n, passed: false },
        pending: 1_890n,
        ending: { days: 30, members: 5, points: 520n },
        members: 20,
        levels: LEVELS,
        withoutLevel: 5,
      },
    });
  });

  it('holds back the points of one to four buyers, and keeps a true zero', async () => {
    const few = { points: 700n, buyers: 4 };
    expect(
      await points({
        given: few,
        owed: { ...few, minor: 700n, passed: true },
        pending: NONE,
        ending: { ...few, days: 30 },
      }),
    ).toMatchObject({
      given: null,
      used: 4_200n,
      usedBp: null,
      owed: null,
      pending: 0n,
      ending: { members: 4, points: null },
    });
    // Points in rewards being made, of buyers without other points: too few for all we know.
    expect(
      await points({ owed: { points: 50n, buyers: 0, minor: 50n, passed: false } }),
    ).toMatchObject({ owed: null });
    expect(await points({ given: NONE })).toMatchObject({ given: 0n, usedBp: null });
    // Four buyers have points that do not end: owed less ending would be theirs.
    expect(await points({ ending: { points: 30_000n, buyers: 13, days: 30 } })).toMatchObject({
      owed: { points: 31_840n },
      ending: { members: 13, points: null },
    });
    // More went back than was used.
    expect(await points({ used: { points: -30n, buyers: 9 } })).toMatchObject({ used: 0n });
    expect(await points({ used: { points: -30n, buyers: 0 } })).toMatchObject({ used: 0n });
  });

  it('says too few members, and is off only when closed with nothing to tell', async () => {
    expect(await points({ members: 4 })).toEqual({
      status: 'not-enough-data',
      name: 'Mondapoint',
      open: true,
      none: false,
      minimum: 5,
    });
    const nothing = { members: 0, given: NONE, used: NONE };
    expect(await points(nothing)).toMatchObject({ status: 'not-enough-data', none: true });
    expect(await points({ ...nothing, open: false })).toEqual({ status: 'off' });
    expect(await points({ open: false })).toMatchObject({ status: 'available', open: false });
    answer = () => Promise.resolve(ok(null));
    expect(await view()).toMatchObject({ value: { points: { status: 'off' } } });
  });

  it('counts who is on no level only when the levels are of one club', async () => {
    expect(await points({ levels: null })).toMatchObject({ levels: null, withoutLevel: null });
    expect(await points({ levels: [] })).toMatchObject({ levels: [], withoutLevel: null });
    const two = [...LEVELS, { programId: 'c2', programName: 'Club', name: 'Friend', members: 2 }];
    expect(await points({ levels: two })).toMatchObject({ withoutLevel: null });
  });

  it('passes a refusal through and is unavailable when loyalty cannot be read', async () => {
    answer = () => Promise.resolve(err({ code: 'access.denied' as const }));
    expect(await view()).toEqual(err({ code: 'access.denied' }));
    const unavailable = err({ code: 'access.unavailable' });
    answer = () => Promise.reject(new TypeError());
    expect(await view()).toEqual(unavailable);
    answer = () => Promise.resolve(ok({ ...FIGURES, currency: 'XXX' }));
    expect(await view()).toEqual(unavailable);
  });
});
