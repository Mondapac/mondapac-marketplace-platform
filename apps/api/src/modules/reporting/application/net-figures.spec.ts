import { parseId, Temporal } from '@mondapac/shared-kernel';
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
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import { EMPTY_LEDGER_SUMS } from '../domain/ledger';
import type { MarketDay } from '../domain/facts';
import type { DayRange } from '../domain/period';
import { RegistryMarketZone } from '../infrastructure/registry-market-zone';
import type { LedgerKpiDependencies } from './ledger-kpi-flow';
import type { LedgerKpiReader, LedgerMatchFacts } from './ports/ledger-kpi-reader';
import { ViewSellerNetEarnings } from './use-cases/view-seller-net-earnings.use-case';

// The net earnings read (dashboards v2, phase 1, PR 4) on both Market fixtures: only the session's
// own seller reads it, in the Market's currency and days, and never before the ledger readiness.
// Mondapac's own net revenue is net-revenue-kpis.spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const gate = createUseCaseGate(markets, {
  check: () => Promise.resolve({ allowed: true as const }),
});
const NOW = Temporal.Instant.from('2026-11-22T14:30:00Z');

/** A week with one matched seller order a day: the minimum the readiness asks for. */
const busyWeek = (today: Temporal.PlainDate): LedgerMatchFacts => {
  const rows = Array.from({ length: 7 }, (_, n) => ({
    sellerOrderId: `so-${n}`,
    day: today.subtract({ days: n + 1 }).toString() as MarketDay,
  }));
  return { paid: rows, commission: rows, knownUnpaid: new Set() };
};

class FakeReader implements LedgerKpiReader {
  readonly calls: { currency: string; range: DayRange; sellerId: string | null }[] = [];
  finished = true;
  failedFacts = 0;
  match: LedgerMatchFacts = { paid: [], commission: [], knownUnpaid: new Set() };

  rangeSums(_market: unknown, currency: string, range: DayRange, sellerId: Id<'Seller'> | null) {
    this.calls.push({ currency, range, sellerId });
    return Promise.resolve({
      sums: {
        ...EMPTY_LEDGER_SUMS,
        commission: { amount: 1500n, baseAmount: 10_000n },
        'refund-commission': { amount: 150n, baseAmount: 1_000n },
        'cashback-seller': { amount: 200n, baseAmount: 0n },
      },
      refreshedAt: null,
    });
  }
  matchFacts() {
    return Promise.resolve(this.match);
  }
  backfillState() {
    return Promise.resolve({ finished: this.finished, failedFacts: this.failedFacts });
  }
}

describe.each(TEST_MARKETS)('the net figures in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const zone = new RegistryMarketZone(markets);
  const currency = zone.currencyOf(market);
  const sellerId = id<'Seller'>(0x5e11);
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: id(0xa1),
      sessionId: id(0x10a1),
      sellerId: null,
    }),
  );
  const seller = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'seller',
      accountId: id(0xb1),
      sessionId: id(0x10b1),
      sellerId,
    }),
  );
  const today = NOW.toZonedDateTimeISO(zone.zoneOf(market)).toPlainDate();
  const range = { from: today.subtract({ days: 6 }).toString(), to: today.toString() };
  let reader: FakeReader;
  let deps: LedgerKpiDependencies;

  beforeEach(() => {
    reader = new FakeReader();
    reader.match = busyWeek(today);
    deps = {
      unitOfWork: {
        run: (_market: unknown, work: () => Promise<unknown>) => work(),
      } as unknown as LedgerKpiDependencies['unitOfWork'],
      reader,
      zone,
      clock: new FixedClock(NOW),
    };
  });

  it('withholds the earnings on a quiet week, a week that does not match and a refused backfill', async () => {
    const earnings = () => new ViewSellerNetEarnings(gate, deps).execute(seller, { range });
    const withheld = { ok: true, value: { ready: false, earnings: null } };
    expect(await earnings()).toMatchObject({ ok: true, value: { ready: true } });
    reader.match = { paid: [], commission: [], knownUnpaid: new Set() };
    expect(await earnings()).toMatchObject(withheld);
    reader.match = {
      paid: [{ sellerOrderId: 'x', day: today.subtract({ days: 2 }).toString() as MarketDay }],
      commission: [],
      knownUnpaid: new Set(),
    };
    expect(await earnings()).toMatchObject(withheld);
    reader.match = busyWeek(today);
    reader.failedFacts = 2;
    expect(await earnings()).toMatchObject(withheld);
  });

  it('refuses a customer', async () => {
    const customer = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId: id(0xc1),
        sessionId: id(0x10c1),
        sellerId: null,
      }),
    );
    expect(await new ViewSellerNetEarnings(gate, deps).execute(customer, { range })).toMatchObject({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(reader.calls).toEqual([]);
  });

  it('refuses a range past today or over the 13 months, by field', async () => {
    const bad = [
      [
        { from: range.from, to: today.add({ days: 1 }).toString() },
        { path: 'to', code: 'future' },
      ],
      [
        { from: today.subtract({ months: 13 }).toString(), to: today.toString() },
        { path: 'from', code: 'too-long' },
      ],
    ] as const;
    for (const [refused, field] of bad) {
      expect(
        await new ViewSellerNetEarnings(gate, deps).execute(seller, { range: refused }),
      ).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [field] },
      });
    }
    expect(reader.calls).toEqual([]);
  });

  it("answers the session seller's own net earnings only, never a seller from input", async () => {
    const input = { range, sellerId: id(0x999) } as never;
    const out = await new ViewSellerNetEarnings(gate, deps).execute(seller, input);
    if (!out.ok) throw new Error(out.error.code);
    expect(reader.calls).toEqual([{ currency, range, sellerId }]);
    // 10000 - 1000 - (1500 - 150) - 200.
    expect(out.value.earnings?.netEarnings).toBe(7450n);
    expect(out.value).not.toHaveProperty('readiness');
    expect(await new ViewSellerNetEarnings(gate, deps).execute(admin, { range })).toMatchObject({
      ok: false,
      error: { code: 'access.denied' },
    });
    reader.finished = false;
    const early = await new ViewSellerNetEarnings(gate, deps).execute(seller, { range });
    expect(early.ok && early.value).toMatchObject({ ready: false, earnings: null });
  });
  it("reads a dashboard period as the Market's own current range", async () => {
    const out = await new ViewSellerNetEarnings(gate, deps).execute(seller, { period: '7d' });
    if (!out.ok) throw new Error(out.error.code);
    expect(reader.calls).toEqual([{ currency, range, sellerId }]);
    expect(out.value.range).toEqual(range);
    expect(out.value.earnings?.netEarnings).toBe(7450n);
    const bad = await new ViewSellerNetEarnings(gate, deps).execute(seller, { period: 'year' });
    expect(bad).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    expect(reader.calls).toHaveLength(1);
  });

  it('gives a call with neither range nor period the strip’s default (30 days)', async () => {
    const thirty = { from: today.subtract({ days: 29 }).toString(), to: today.toString() };
    for (const input of [{}, { period: undefined }, null as never]) {
      reader.calls.length = 0;
      const out = await new ViewSellerNetEarnings(gate, deps).execute(seller, input);
      if (!out.ok) throw new Error(out.error.code);
      expect(out.value.range).toEqual(thirty);
      expect(reader.calls).toEqual([{ currency, range: thirty, sellerId }]);
    }
  });

  it('reads a custom range query as the KPI strip does, and refuses it by field', async () => {
    const out = await new ViewSellerNetEarnings(gate, deps).execute(seller, {
      period: 'custom',
      from: range.from,
      to: range.to,
    });
    if (!out.ok) throw new Error(out.error.code);
    expect(out.value.range).toEqual(range);
    const tomorrow = today.add({ days: 1 }).toString();
    const refusals: [Record<string, unknown>, unknown][] = [
      [{ from: range.from, to: tomorrow }, [{ path: 'to', code: 'future' }]],
      [{ from: range.to, to: range.from }, [{ path: 'from', code: 'after-to' }]],
      [
        { from: today.subtract({ months: 14 }).toString(), to: range.to },
        [{ path: 'from', code: 'too-long' }],
      ],
      [{ period: 'custom', from: range.from }, [{ path: 'to', code: 'required' }]],
    ];
    for (const [query, fields] of refusals) {
      expect(await new ViewSellerNetEarnings(gate, deps).execute(seller, query)).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields },
      });
    }
    expect(reader.calls).toHaveLength(1);
  });

  it("counts a period in the Market's local day, not the UTC day, near midnight", async () => {
    const tz = zone.zoneOf(market);
    // 00:30 local on 22 Nov: in UTC that is the 21st for a zone ahead of UTC, the 22nd for UTC itself.
    const local = Temporal.ZonedDateTime.from({
      timeZone: tz,
      year: 2026,
      month: 11,
      day: 22,
      hour: 0,
      minute: 30,
    });
    const nearMidnight = { ...deps, clock: new FixedClock(local.toInstant()) };
    const localToday = '2026-11-22';
    const week = Temporal.PlainDate.from(localToday);
    const rows = Array.from({ length: 7 }, (_, n) => ({
      sellerOrderId: `so-${n}`,
      day: week.subtract({ days: n + 1 }).toString() as MarketDay,
    }));
    reader.match = { paid: rows, commission: rows, knownUnpaid: new Set() };
    const out = await new ViewSellerNetEarnings(gate, nearMidnight).execute(seller, {
      period: 'today',
    });
    if (!out.ok) throw new Error(out.error.code);
    expect(out.value.range).toEqual({ from: localToday, to: localToday });
    const utcDay = local.toInstant().toString().slice(0, 10);
    if (tz !== 'UTC') expect(utcDay === localToday).toBe(local.offsetNanoseconds <= 0);
  });
});
