import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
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
import { WalletReportingFacadeImplementation } from '../presentation/wallet-reporting.facade';
import type { CreditReportDependencies } from './admin-credit-report-flow';
import { AdminCreditsByIdQuery } from './use-cases/admin-credits-by-id.use-case';
import { AdminCreditsGivenQuery } from './use-cases/admin-credits-given.use-case';
import type { PointsCreditReader } from './ports/admin-credit-report.reader';
import { PointsCreditsByIdQuery } from './use-cases/points-credits-by-id.use-case';
import { PointsCreditsGivenQuery } from './use-cases/points-credits-given.use-case';
import { PointsCreditCostQuery } from './use-cases/points-credit-cost.use-case';

// Net revenue PR 1.2: reporting's reads of the credits admins gave are rule `system`. A signed-in
// person is refused before any read even with every permission granted, and a malformed request is
// refused before any read, on both Market fixtures. The credits given for points (marketing plan PR 6.3)
// are the other way round: an admin acting as themselves asks, and nobody else.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, {
  check: () => Promise.resolve({ allowed: true as const }),
});
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const at = (text: string) => Temporal.Instant.from(text);

describe.each(TEST_MARKETS)('the admin credit reads of reporting (wallet) in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  let asked: unknown[];
  let deps: CreditReportDependencies<'WalletCreditRequest'>;

  beforeEach(() => {
    asked = [];
    deps = {
      unitOfWork: {
        run: (_market: unknown, work: () => Promise<unknown>, options: unknown) => {
          expect(options).toEqual({ readOnly: true });
          return work();
        },
      } as unknown as CreditReportDependencies<'WalletCreditRequest'>['unitOfWork'],
      reader: {
        creditsOf: (_market, ids) => {
          asked.push(ids);
          return Promise.resolve([]);
        },
        creditsGiven: (_market, given, after, limit) => {
          asked.push({ given, after, limit });
          return Promise.resolve({ credits: [], next: null });
        },
      },
    };
  });
  const facade = () => {
    const points: PointsCreditReader = {
      creditsOf: (_market, ids) => {
        asked.push({ points: ids });
        return Promise.resolve([]);
      },
      creditsGiven: (_market, given, after, limit) => {
        asked.push({ points: { given, after, limit } });
        return Promise.resolve({ credits: [], next: null });
      },
      given: (_market, given, currency) => {
        asked.push({ given, currency });
        return Promise.resolve({ count: 2, amount: 700n });
      },
    };
    const { unitOfWork } = deps;
    return new WalletReportingFacadeImplementation(
      new AdminCreditsByIdQuery(gate, deps),
      new AdminCreditsGivenQuery(gate, deps),
      new PointsCreditCostQuery(gate, { unitOfWork, credits: points }),
      new PointsCreditsByIdQuery(gate, { unitOfWork, reader: points }),
      new PointsCreditsGivenQuery(gate, { unitOfWork, reader: points }),
    );
  };

  const person = (population: 'admin' | 'seller' | 'customer') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id(0xa1),
        sessionId: id(0x1001),
        sellerId: population === 'seller' ? id(0x5e11) : null,
      }),
    );
  const system = testCallContext(market, 'system');
  const window = { from: null, to: at('2026-12-01T00:00:00Z') };

  it.each(['admin', 'seller', 'customer'] as const)(
    'refuses a signed-in %s on every read, before any read',
    async (population) => {
      const context = person(population);
      for (const result of [
        await facade().adminCredits(context, { creditIds: [id(1)] }),
        await facade().adminCreditsGiven(context, { window, after: null, limit: 10 }),
        await facade().pointsCredits(context, { creditIds: [id(1)] }),
        await facade().pointsCreditsGiven(context, { window, after: null, limit: 10 }),
      ]) {
        expect(result).toMatchObject({ ok: false, error: { code: 'access.denied' } });
      }
      expect(asked).toEqual([]);
    },
  );

  it('answers the system actor in a read-only unit, each id asked once', async () => {
    expect(await facade().adminCredits(system, { creditIds: [id(1), id(2), id(1)] })).toMatchObject(
      { ok: true },
    );
    expect(
      await facade().adminCreditsGiven(system, { window, after: id(4), limit: 500 }),
    ).toMatchObject({ ok: true });
    expect(asked).toEqual([[id(1), id(2)], { given: window, after: id(4), limit: 500 }]);

    asked = [];
    expect((await facade().pointsCredits(system, { creditIds: [id(1), id(1)] })).ok).toBe(true);
    expect(
      (await facade().pointsCreditsGiven(system, { window, after: id(4), limit: 500 })).ok,
    ).toBe(true);
    expect(asked).toEqual([
      { points: [id(1)] },
      { points: { given: window, after: id(4), limit: 500 } },
    ]);
  });

  it('refuses a malformed, empty or oversized request before any read', async () => {
    const invalid = { ok: false, error: { code: 'validation.failed' } };
    for (const ids of [[], null, ['x'], Array.from({ length: 101 }, (_, n) => id(n + 1))]) {
      expect(await facade().adminCredits(system, { creditIds: ids } as never)).toEqual(invalid);
      expect(await facade().pointsCredits(system, { creditIds: ids } as never)).toEqual(invalid);
    }
    for (const input of [
      { window: { from: window.to, to: window.to }, after: null, limit: 1 },
      { window: { from: '2026-01-01', to: window.to }, after: null, limit: 1 },
      { window: null, after: null, limit: 1 },
      { window, after: 'nope', limit: 1 },
      { window, after: null, limit: 0 },
      { window, after: null, limit: 501 },
      { window, after: null, limit: 1.5 },
    ]) {
      expect(await facade().adminCreditsGiven(system, input as never)).toEqual(invalid);
      expect(await facade().pointsCreditsGiven(system, input as never)).toEqual(invalid);
    }
    expect(asked).toEqual([]);
  });

  it('answers what was given for points to an admin acting as themselves only', async () => {
    const days = { from: at('2026-11-01T00:00:00Z'), to: at('2026-12-01T00:00:00Z') };
    const cost = (context: typeof system, input: unknown = { window: days, currency: 'AUD' }) =>
      facade().pointsCreditCost(context, input as never);
    const admin = person('admin');
    const actingAs = Object.assign(
      Object.create(Object.getPrototypeOf(admin) as object) as object,
      admin,
      { actor: { ...admin.actor, actingAs: { sellerId: id(0x5e12) } } },
    ) as typeof admin;
    for (const context of [system, person('seller'), person('customer'), actingAs]) {
      expect(await cost(context)).toMatchObject({ ok: false, error: { code: 'access.denied' } });
    }
    for (const input of [
      { window: { from: days.to, to: days.from }, currency: 'AUD' },
      { window: { from: days.to, to: days.to }, currency: 'AUD' },
      { window: { from: days.from, to: days.from.add({ hours: 24 * 401 }) }, currency: 'AUD' },
      { window: days, currency: 'aud' },
      { window: { from: days.from, to: 'tomorrow' as never }, currency: 'AUD' },
    ]) {
      expect(await cost(admin, input)).toEqual({ ok: false, error: { code: 'validation.failed' } });
    }
    expect(asked).toEqual([]);
    expect(await cost(admin)).toEqual({ ok: true, value: { count: 2, amount: 700n } });
    expect(asked).toEqual([{ given: days, currency: 'AUD' }]);
  });
});
