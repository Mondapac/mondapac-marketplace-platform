import { Logger } from '@nestjs/common';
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
import { RegistryMarketZone } from '../infrastructure/registry-market-zone';
import type { TodayReader } from './ports/today-reader';
import type { TodayDependencies } from './today-flow';
import { ViewMarketplaceTodayOrders } from './use-cases/view-marketplace-today-orders.use-case';
import { ViewMarketplaceTodaySales } from './use-cases/view-marketplace-today-sales.use-case';

// The two "Today so far" reads (dashboard v3, PR 2) on both Market fixtures: the Market's own day
// and currency, last week cut at the same local time, a platform admin only, and a store failure
// that says so without its message.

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

describe.each(TEST_MARKETS)('today so far in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const actor = (population: 'admin' | 'seller') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id(0xa1),
        sessionId: id(0xa2),
        sellerId: population === 'seller' ? id(0xa3) : null,
      }),
    );
  const zone = new RegistryMarketZone(markets);
  const local = NOW.toZonedDateTimeISO(zone.zoneOf(market)).toPlainDateTime();
  const DAY = local.toPlainDate().toString();
  const WEEK_AGO = local.toPlainDate().subtract({ days: 7 }).toString();
  const BEFORE = local.subtract({ days: 7 }).toZonedDateTime(zone.zoneOf(market)).toInstant();
  const currency = zone.currencyOf(market);

  let asked: { currency: string; day: string; before: string | null }[];
  let failing: boolean;
  const answer = <T>(
    rowCurrency: string,
    part: Parameters<TodayReader['salesOf']>[2],
    t: T,
    w: T,
  ) => {
    asked.push({ currency: rowCurrency, day: part.day, before: part.before?.toString() ?? null });
    if (failing) return Promise.reject(new TypeError('secret row 42'));
    return Promise.resolve(part.before === null ? t : w);
  };
  const reader: TodayReader = {
    salesOf: (_market, rowCurrency, part) =>
      answer(
        rowCurrency,
        part,
        { sellerOrders: 6, goodsAmount: 30_000n },
        { sellerOrders: 5, goodsAmount: 20_000n },
      ),
    ordersOf: (_market, rowCurrency, part) =>
      answer(
        rowCurrency,
        part,
        { sellerOrders: 6, firstTimeBuyers: 2 },
        { sellerOrders: 5, firstTimeBuyers: 3 },
      ),
  };
  const deps: TodayDependencies = {
    reader,
    zone,
    clock: new FixedClock(NOW),
    unitOfWork: {
      run: (_market: unknown, work: () => Promise<unknown>, options?: { readOnly?: boolean }) => {
        if (options?.readOnly !== true) throw new Error('expected a read-only unit');
        return work();
      },
    } as unknown as TodayDependencies['unitOfWork'],
  };
  const sales = new ViewMarketplaceTodaySales(gate, deps);
  const orders = new ViewMarketplaceTodayOrders(gate, deps);

  beforeEach(() => {
    asked = [];
    failing = false;
  });
  afterEach(() => jest.restoreAllMocks());

  it('reads the Market day and the same weekday last week up to the same local time', async () => {
    const window = {
      timezone: zone.zoneOf(market),
      until: NOW,
      today: { day: DAY, before: null },
      lastWeek: { day: WEEK_AGO, before: BEFORE },
    };
    expect(await sales.execute(actor('admin'), {})).toEqual(
      ok({
        window,
        currency,
        sales: {
          value: 30_000n,
          previous: 20_000n,
          change: { value: 5000, direction: 'up', state: 'ok' },
          naReason: null,
        },
      }),
    );
    expect(await orders.execute(actor('admin'), {})).toEqual(
      ok({
        window,
        orders: {
          value: 6,
          previous: 5,
          change: { value: 2000, direction: 'up', state: 'ok' },
          naReason: null,
        },
        firstTimeBuyers: {
          value: 2,
          previous: 3,
          change: { value: 0, direction: 'flat', state: 'na' },
          naReason: 'small-base',
        },
      }),
    );
    const both = [
      { currency, day: DAY, before: null },
      { currency, day: WEEK_AGO, before: BEFORE.toString() },
    ];
    expect(asked).toEqual([...both, ...both]);
  });

  it('refuses a seller, and an admin acting as one, before any read', async () => {
    const own = actor('admin');
    const actingAs = Object.assign(
      Object.create(Object.getPrototypeOf(own) as object) as object,
      own,
      { actor: { ...own.actor, actingAs: { sellerId: id(0xb3) } } },
    ) as CallContext;
    // The real gate refuses a hand-built context first; admitted here, the use case's own check answers.
    for (const read of [sales, orders]) {
      jest.spyOn(gate, 'admit').mockResolvedValueOnce(ok(actingAs));
      expect(await read.execute(actingAs, {})).toEqual(err({ code: 'access.denied' }));
    }
    for (const read of [sales, orders]) {
      expect(await read.execute(actor('seller'), {})).toEqual(err({ code: 'access.denied' }));
    }
    expect(asked).toEqual([]);
  });

  it('answers access.unavailable when the store fails, and logs only the class', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    failing = true;
    for (const read of [sales, orders]) {
      expect(await read.execute(actor('admin'), {})).toEqual(err({ code: 'access.unavailable' }));
    }
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[0]![0]).toMatchObject({ figure: 'sales', thrown: 'TypeError' });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret');
  });
});
