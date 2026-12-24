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
import type { AdminCreditReportDependencies } from './admin-credit-report-flow';
import { AdminCreditsByIdQuery } from './use-cases/admin-credits-by-id.use-case';
import { AdminCreditsGivenQuery } from './use-cases/admin-credits-given.use-case';

// Net revenue PR 1.2: reporting's reads of the credits admins gave are rule `system`. A signed-in
// person is refused before any read even with every permission granted, and a malformed request is
// refused before any read, on both Market fixtures.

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
  let deps: AdminCreditReportDependencies;

  beforeEach(() => {
    asked = [];
    deps = {
      unitOfWork: {
        run: (_market: unknown, work: () => Promise<unknown>, options: unknown) => {
          expect(options).toEqual({ readOnly: true });
          return work();
        },
      } as unknown as AdminCreditReportDependencies['unitOfWork'],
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
  const facade = () =>
    new WalletReportingFacadeImplementation(
      new AdminCreditsByIdQuery(gate, deps),
      new AdminCreditsGivenQuery(gate, deps),
    );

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
  });

  it('refuses a malformed, empty or oversized request before any read', async () => {
    const invalid = { ok: false, error: { code: 'validation.failed' } };
    for (const ids of [[], null, ['x'], Array.from({ length: 101 }, (_, n) => id(n + 1))]) {
      expect(await facade().adminCredits(system, { creditIds: ids } as never)).toEqual(invalid);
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
    }
    expect(asked).toEqual([]);
  });
});
