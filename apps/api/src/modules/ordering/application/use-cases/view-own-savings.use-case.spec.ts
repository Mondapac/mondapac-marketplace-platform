import { err, money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, Money, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { WalletFailure } from '../../../wallet';
import { ViewOwnSavings, type OwnSavingsDependencies } from './view-own-savings.use-case';

// What the answer is made of. What counts of an order has a database spec.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each([
  ['AU', 'Australia/Brisbane', 'AUD'],
  ['ZZ', 'Pacific/Auckland', 'JPY'],
] as const)('ViewOwnSavings in market %s', (code, zone, currency) => {
  const market = testMarketContext(code, 'default');
  const customer = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'customer',
      accountId: '01990000-0000-7000-8000-0000000000c1' as Id<'Account'>,
      sessionId: '01990000-0000-7000-8000-000000000061' as Id<'Session'>,
      sellerId: null,
    }),
  );
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let credit: Result<Money, WalletFailure>;
  let windows: { from: string; to: string }[];
  const view = (now: string, context = customer) => {
    const note = ({ from, to }: { from: Temporal.Instant; to: Temporal.Instant }) =>
      windows.push({ from: from.toString(), to: to.toString() });
    const deps: OwnSavingsDependencies = {
      unitOfWork: {
        run: (_market: unknown, work: () => unknown) => work(),
      } as unknown as OwnSavingsDependencies['unitOfWork'],
      savings: {
        savingsOf: (_market, _account, window) => {
          note(window);
          return Promise.resolve({ goodsMinor: 500n, deliveryMinor: 100n });
        },
      },
      wallet: {
        ownPromoCreditSpent: (_context, window) => {
          note(window);
          return Promise.resolve(credit);
        },
      },
      policy: { currency: () => currency },
      zones: { zoneOf: () => zone },
      clock: new FixedClock(Temporal.Instant.from(now)),
    };
    return new ViewOwnSavings(gate, deps).execute(context, {});
  };

  beforeEach(() => {
    credit = ok(money(70n, currency));
    windows = [];
  });

  it("starts the year at midnight of the Market's own zone, for both parts", async () => {
    // Already 2027 in both zones, still 2026 in UTC.
    const now = '2026-12-31T20:00:00Z';
    expect(await view(now)).toMatchObject({ ok: true, value: { year: 2027 } });
    const from = Temporal.PlainDate.from('2027-01-01').toZonedDateTime(zone).toInstant().toString();
    expect(windows).toEqual(
      Array.from({ length: 2 }, () => ({ from, to: '2026-12-31T20:00:00.001Z' })),
    );
  });

  it('is refused in an acting-as session, before anything is read', async () => {
    const actingAs = {
      ...customer,
      actor: {
        ...customer.actor,
        actingAs: { adminAccountId: '01990000-0000-7000-8000-0000000000ad' },
      },
    };
    const refused = await view('2026-12-25T00:00:00Z', actingAs).catch(() => 'refused by the gate');
    expect(refused).not.toMatchObject({ ok: true });
    expect(windows).toEqual([]);
  });

  it('counts no credit where the wallet is off, and never leaves one out that cannot be read', async () => {
    credit = err({ code: 'wallet.disabled' });
    expect(await view('2026-12-25T00:00:00Z')).toEqual(
      ok({ year: 2026, currency, goodsMinor: 500n, deliveryMinor: 100n, creditMinor: 0n }),
    );
    credit = err({ code: 'wallet.unavailable' });
    expect(await view('2026-12-25T00:00:00Z')).toEqual(err({ code: 'ordering.check-unavailable' }));
    credit = ok(money(70n, 'EUR'));
    expect(await view('2026-12-25T00:00:00Z')).toEqual(err({ code: 'ordering.check-unavailable' }));
  });
});
