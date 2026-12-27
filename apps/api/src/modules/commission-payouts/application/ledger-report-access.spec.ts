import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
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
import type { LedgerReportDependencies } from './ledger-report-flow';
import type { LedgerReportReader } from './ports/ledger-report.reader';
import { CommissionRewardCostQuery } from './use-cases/commission-reward-cost.use-case';
import { DeliveryCreditsQuery } from './use-cases/delivery-credits.use-case';
import { LedgerEntriesRecordedQuery } from './use-cases/ledger-entries-recorded.use-case';
import { LedgerNetRevenueEntriesQuery } from './use-cases/ledger-net-revenue-entries.use-case';
import { LedgerReportEntriesQuery } from './use-cases/ledger-report-entries.use-case';

// Reporting's reads of the seller ledger (dashboards v2, phase 1, PR 4) are rule `system`: only
// reporting's worker reaches them. A platform admin, a seller or a customer is `access.denied`
// before any read, even with every permission granted, on both Market fixtures.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, {
  check: () => Promise.resolve({ allowed: true as const }),
});
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};

describe.each(TEST_MARKETS)('the ledger report reads in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  let reads: number;
  let deps: LedgerReportDependencies;

  beforeEach(() => {
    reads = 0;
    const reader: LedgerReportReader = {
      entriesOf: () => {
        reads += 1;
        return Promise.resolve([]);
      },
      deliveryCreditsOf: () => {
        reads += 1;
        return Promise.resolve([]);
      },
      netRevenueEntriesOf: () => {
        reads += 1;
        return Promise.resolve([]);
      },
      entriesRecorded: () => {
        reads += 1;
        return Promise.resolve({ entries: [], next: null } as never);
      },
      rewardCost: () => {
        reads += 1;
        return Promise.resolve({ orders: 1, uses: 2, amount: 30n });
      },
    };
    deps = {
      unitOfWork: {
        run: (_market: unknown, work: () => Promise<unknown>) => work(),
      } as unknown as LedgerReportDependencies['unitOfWork'],
      reader,
    };
  });

  const actor = (population: 'admin' | 'seller' | 'customer', n: number) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id(n),
        sessionId: id(0x1000 + n),
        sellerId: population === 'seller' ? id(0x5e11) : null,
      }),
    );
  const entriesInput = { sellerOrderIds: [id<'SellerOrder'>(0x50)] };
  const recordedInput = {
    window: { from: null, to: Temporal.Instant.from('2026-11-22T00:00:00Z') },
    after: null,
    limit: 10,
  };

  it.each([
    ['a platform admin', 'admin', 0xa1],
    ['a seller', 'seller', 0xb1],
    ['a customer', 'customer', 0xc1],
  ] as const)('refuses %s on every read', async (_label, population, n) => {
    const context = actor(population, n);
    expect(
      await new LedgerReportEntriesQuery(gate, deps).execute(context, entriesInput),
    ).toMatchObject({ ok: false, error: { code: 'access.denied' } });
    expect(
      await new LedgerEntriesRecordedQuery(gate, deps).execute(context, recordedInput),
    ).toMatchObject({ ok: false, error: { code: 'access.denied' } });
    expect(await new DeliveryCreditsQuery(gate, deps).execute(context, entriesInput)).toMatchObject(
      {
        ok: false,
        error: { code: 'access.denied' },
      },
    );
    expect(
      await new LedgerNetRevenueEntriesQuery(gate, deps).execute(context, entriesInput),
    ).toMatchObject({ ok: false, error: { code: 'access.denied' } });
    expect(reads).toBe(0);
  });

  describe('the cost of the commission rewards', () => {
    const window = {
      from: Temporal.Instant.from('2026-11-01T00:00:00Z'),
      to: Temporal.Instant.from('2026-11-08T00:00:00Z'),
    };
    const ask = (
      context: CallContext,
      request: { window: typeof window; currency: string } = { window, currency: 'AUD' },
      rewardsOpen = () => Promise.resolve(true),
    ) => {
      const policy = { rewardsOpen };
      return new CommissionRewardCostQuery(gate, { ...deps, policy }).execute(context, request);
    };

    it('is for a platform admin as themselves, and says whether rewards are given now', async () => {
      const admin = actor('admin', 0xa1);
      const totals = { orders: 1, uses: 2, amount: 30n };
      expect(await ask(admin)).toEqual(ok({ allowed: true, ...totals }));
      const no = () => Promise.resolve(false);
      expect(await ask(admin, undefined, no)).toEqual(ok({ allowed: false, ...totals }));
      const fault = () => Promise.reject(new Error('tax topics: tax.unavailable'));
      expect(await ask(admin, undefined, fault)).toEqual(ok({ allowed: false, ...totals }));
      expect(reads).toBe(3);
      const actingAs = Object.assign(
        Object.create(Object.getPrototypeOf(admin) as object) as object,
        admin,
        { actor: { ...admin.actor, actingAs: { sellerId: id(0x5e12) } } },
      ) as typeof admin;
      for (const context of [actor('seller', 0xb1), actor('customer', 0xc1), actingAs]) {
        expect(await ask(context)).toMatchObject({ ok: false, error: { code: 'access.denied' } });
      }
      expect(reads).toBe(3);
    });

    it('refuses an empty, turned or too long window and a bad currency before any read', async () => {
      const admin = actor('admin', 0xa1);
      for (const request of [
        { window: { from: window.from, to: window.from }, currency: 'AUD' },
        { window: { from: window.to, to: window.from }, currency: 'AUD' },
        {
          window: { from: window.from, to: window.from.add({ hours: 401 * 24 }) },
          currency: 'AUD',
        },
        { window, currency: 'aud' },
      ]) {
        expect(await ask(admin, request)).toEqual(err({ code: 'validation.failed' }));
      }
      expect(reads).toBe(0);
    });
  });

  it('answers the system actor', async () => {
    const context = testCallContext(market, 'system');
    expect(
      await new LedgerReportEntriesQuery(gate, deps).execute(context, entriesInput),
    ).toMatchObject({ ok: true });
    expect(
      await new LedgerEntriesRecordedQuery(gate, deps).execute(context, recordedInput),
    ).toMatchObject({ ok: true });
    expect(await new DeliveryCreditsQuery(gate, deps).execute(context, entriesInput)).toMatchObject(
      {
        ok: true,
      },
    );
    expect(
      await new LedgerNetRevenueEntriesQuery(gate, deps).execute(context, entriesInput),
    ).toMatchObject({ ok: true });
    expect(reads).toBe(4);
  });

  it('refuses a malformed, empty or oversized request for either newer read before any read', async () => {
    const context = testCallContext(market, 'system');
    for (const sellerOrderIds of [
      [],
      null,
      ['not-an-id'],
      Array.from({ length: 101 }, (_, n) => id(n + 1)),
    ]) {
      for (const Query of [DeliveryCreditsQuery, LedgerNetRevenueEntriesQuery]) {
        expect(
          await new Query(gate, deps).execute(context, { sellerOrderIds } as never),
        ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      }
    }
    expect(reads).toBe(0);
  });
});
