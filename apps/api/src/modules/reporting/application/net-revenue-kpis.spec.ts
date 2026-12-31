import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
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
import type { PermissionKey } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import type { MarketDay } from '../domain/facts';
import type { NetRevenueHistory, NetRevenueSums, OrderGroup } from '../domain/net-revenue-figure';
import type { DayRange } from '../domain/period';
import { RegistryMarketZone } from '../infrastructure/registry-market-zone';
import type { NetRevenueKpiDependencies } from './net-revenue-kpi-flow';
import { ViewMarketplaceCommission } from './use-cases/view-marketplace-commission.use-case';
import { ViewMarketplaceNetRevenueBreakdown } from './use-cases/view-marketplace-net-revenue-breakdown.use-case';

// The two reads of the net revenue figure (net revenue, PR 3.1) on both Market fixtures: who may
// read which, the Market's days and currency, and no amount before every history is loaded.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
/** The real gate over the keys an admin holds. */
const gateOf = (keys: readonly PermissionKey[]) =>
  createUseCaseGate(markets, {
    check: (_context, { rule }) =>
      Promise.resolve(
        rule.kind === 'permissions' && rule.allOf.every((key) => keys.includes(key))
          ? { allowed: true as const }
          : { allowed: false as const, denial: { code: 'access.denied' as const } },
      ),
  });
const KEYS = ViewMarketplaceNetRevenueBreakdown.access.rule as {
  readonly allOf: readonly PermissionKey[];
};
const NOW = Temporal.Instant.from('2026-11-22T14:30:00Z');
const DONE = { finished: true, failedFacts: 0 };

const group = (over: Partial<OrderGroup> = {}): OrderGroup => ({
  status: 'counted',
  commissionKnown: true,
  orders: 40,
  gmv: 400_000n,
  commission: 52_000n,
  deliveryResult: -2_000n,
  platformDiscounts: 4_000n,
  cashback: 1_000n,
  platformRefunds: 0n,
  fees: 7_000n,
  lostDisputes: 0n,
  ...over,
});

describe.each(TEST_MARKETS)('the net revenue figure in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const zone = new RegistryMarketZone(markets);
  const currency = zone.currencyOf(market);
  const today = NOW.toZonedDateTimeISO(zone.zoneOf(market)).toPlainDate();
  const day = (back: number) => today.subtract({ days: back }).toString() as MarketDay;
  const actorOf = (population: 'admin' | 'customer') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id(0xa1),
        sessionId: id(0x10a1),
        sellerId: null,
      }),
    );
  const admin = actorOf('admin');

  let calls: { currency: string; range: DayRange }[];
  let current: NetRevenueSums;
  let history: NetRevenueHistory;
  let estimatesAsked: DayRange[];
  let deps: NetRevenueKpiDependencies;
  type FeeRead = NetRevenueKpiDependencies['accountFees']['accountFeeTotal'];
  let feeWindows: Parameters<FeeRead>[1][];
  let feeAnswer: Awaited<ReturnType<FeeRead>>;

  beforeEach(() => {
    calls = [];
    estimatesAsked = [];
    feeWindows = [];
    feeAnswer = ok({ amount: 2_750n, currency, readTo: NOW });
    current = { groups: [group()], salesGmv: 400_000n, credits: 500n };
    history = { orders: DONE, referralCredits: DONE, adminCredits: DONE, pointsCredits: DONE };
    const week = Array.from({ length: 7 }, (_, n) => ({
      sellerOrderId: `so-${n}`,
      day: day(n + 1),
    }));
    deps = {
      unitOfWork: {
        run: (_market: unknown, work: () => Promise<unknown>, options: unknown) => {
          expect(options).toEqual({ readOnly: true });
          return work();
        },
      } as unknown as NetRevenueKpiDependencies['unitOfWork'],
      reader: {
        rangeSums: (_market, asked, range) => {
          calls.push({ currency: asked, range });
          return Promise.resolve({
            sums: range.to === day(0) ? current : { groups: [], salesGmv: 0n, credits: 0n },
            refreshedAt: null,
          });
        },
        estimatedDeliveries: (_market, _currency, range) => {
          estimatesAsked.push(range);
          return Promise.resolve(12);
        },
        history: () => Promise.resolve(history),
      },
      ledger: {
        matchFacts: () => Promise.resolve({ paid: week, commission: week, knownUnpaid: new Set() }),
        backfillState: () => Promise.resolve(DONE),
      },
      zone,
      clock: new FixedClock(NOW),
      accountFees: {
        accountFeeTotal: (_context, window) => {
          feeWindows.push(window);
          return Promise.resolve(feeAnswer);
        },
      },
    };
  });

  const breakdown = (context = admin, keys: readonly PermissionKey[] = KEYS.allOf) =>
    new ViewMarketplaceNetRevenueBreakdown(gateOf(keys), deps).execute(context, { period: '7d' });
  const commission = (context = admin, keys: readonly PermissionKey[] = KEYS.allOf) =>
    new ViewMarketplaceCommission(gateOf(keys), deps).execute(context, { period: '7d' });

  it('answers the period on the Market’s days and in its currency', async () => {
    const out = await breakdown();
    if (!out.ok) throw new Error(out.error.code);
    expect(calls).toEqual([
      { currency, range: { from: day(6), to: day(0) } },
      { currency, range: { from: day(13), to: day(7) } },
    ]);
    expect(out.value).toMatchObject({
      currency,
      readiness: { ready: true },
      current: {
        figure: { status: 'complete', total: 37_500n, creditsWithoutOrder: 500n, takeRateBp: 938 },
        coverage: { orders: 40, counted: 40 },
      },
      previous: { figure: { status: 'complete', total: 0n, takeRateBp: null } },
      estimatedDeliveries: 12,
    });
    expect(estimatesAsked).toEqual([{ from: day(6), to: day(0) }]);
  });

  it('puts Stripe’s other bills of the same Market days beside the figure, never in it', async () => {
    const start = (n: number) =>
      today.subtract({ days: n }).toZonedDateTime(zone.zoneOf(market)).toInstant();
    const beside = async () => {
      const out = await breakdown();
      if (!out.ok) throw new Error(out.error.code);
      expect(out.value.current.figure).toMatchObject({ status: 'complete', total: 37_500n });
      return out.value.accountFees;
    };
    expect(await beside()).toEqual({ amount: 2_750n, readUntil: null });
    expect(feeWindows.map(({ from, to }) => [from.toString(), to.toString()])).toEqual([
      [start(6).toString(), start(-1).toString()],
    ]);
    const answered = { amount: 2_750n, currency };
    feeAnswer = ok({ ...answered, readTo: start(1) });
    expect(await beside()).toEqual({ amount: 2_750n, readUntil: day(2) });
    feeAnswer = ok({ ...answered, readTo: start(1).add({ hours: 18 }) });
    expect(await beside()).toEqual({ amount: 2_750n, readUntil: day(2) });
    for (const unknown of [
      ok({ ...answered, readTo: null }),
      ok({ ...answered, readTo: start(6) }),
      // Not one day of the period was read to its end.
      ok({ ...answered, readTo: start(6).add({ hours: 5 }) }),
      ok({ ...answered, currency: 'XXX', readTo: NOW }),
      err({ code: 'access.denied' as const }),
    ]) {
      feeAnswer = unknown;
      expect(await beside()).toBeNull();
    }
    deps = {
      ...deps,
      accountFees: { accountFeeTotal: () => Promise.reject(new TypeError('boom')) },
    };
    expect(await beside()).toBeNull();
  });

  it.each(['orders', 'referralCredits', 'adminCredits', 'pointsCredits'] as const)(
    'answers no amount, but the coverage, until the history of %s has ended',
    async (kind) => {
      history = { ...history, [kind]: { finished: false, failedFacts: 0 } };
      const out = await breakdown();
      if (!out.ok) throw new Error(out.error.code);
      for (const range of [out.value.current, out.value.previous]) {
        expect(range.figure).toEqual({
          status: 'withheld',
          reason: 'history-not-loaded',
          missing: expect.any(Array) as unknown,
        });
      }
      expect(out.value.current.coverage).toMatchObject({ orders: 40, counted: 40 });
      expect(out.value.estimatedDeliveries).toBeNull();
      expect(estimatesAsked).toEqual([]);
      const alone = await commission();
      expect(alone.ok && alone.value.current.figure).toEqual({
        status: 'withheld',
        reason: 'history-not-loaded',
      });
    },
  );

  it('answers no amount until a week of the ledger matched', async () => {
    deps = {
      ...deps,
      ledger: {
        ...deps.ledger,
        matchFacts: () => Promise.resolve({ paid: [], commission: [], knownUnpaid: new Set() }),
      },
    };
    const out = await breakdown();
    expect(out.ok && out.value).toMatchObject({
      readiness: { ready: false, reason: 'insufficient-activity' },
      current: { figure: { status: 'withheld', reason: 'ledger-not-ready' } },
    });
  });

  it.each(KEYS.allOf)(
    'refuses the breakdown to an admin without %s, before any read',
    async (key) => {
      const rest = KEYS.allOf.filter((held) => held !== key);
      expect(await breakdown(admin, rest)).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(calls).toEqual([]);
      expect(rest).toHaveLength(2);
    },
  );

  it('answers the commission alone with the money key, and nothing of the other parts', async () => {
    current = {
      groups: [group(), group({ status: 'waiting', orders: 2, gmv: 1n, commission: 900n })],
      salesGmv: 400_001n,
      credits: 500n,
    };
    const out = await commission(admin, ['commission-payouts.settlement.view' as PermissionKey]);
    if (!out.ok) throw new Error(out.error.code);
    expect(Object.keys(out.value).sort()).toEqual([
      'change',
      'currency',
      'current',
      'generatedAt',
      'period',
      'previous',
      'readiness',
      'refreshedAt',
    ]);
    expect(out.value.current).toEqual({
      figure: { status: 'complete', amount: 52_900n },
      orders: 42,
      known: 42,
    });
    expect(await commission(admin, KEYS.allOf.slice(1))).toMatchObject({ ok: false });
  });

  it('refuses both to an admin acting as a seller and to a customer', async () => {
    for (const context of [
      { ...admin, actor: { ...admin.actor, actingAs: { adminAccountId: id(0xa1) } } } as never,
      actorOf('customer'),
    ]) {
      expect(await breakdown(context)).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(await commission(context)).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
    }
    expect(calls).toEqual([]);
  });

  it('refuses a range that ends after the Market’s today, and answers a failed store as such', async () => {
    const late = await new ViewMarketplaceNetRevenueBreakdown(gateOf(KEYS.allOf), deps).execute(
      admin,
      { period: { from: day(1), to: today.add({ days: 1 }).toString() } as never },
    );
    expect(late).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'to', code: 'future' }] },
    });
    deps = {
      ...deps,
      reader: { ...deps.reader, history: () => Promise.reject(new TypeError('boom')) },
    };
    expect(await breakdown()).toEqual({ ok: false, error: { code: 'access.unavailable' } });
  });
});
