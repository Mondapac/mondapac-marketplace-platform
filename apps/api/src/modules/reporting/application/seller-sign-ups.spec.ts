import { Logger } from '@nestjs/common';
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
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import type { InstantWindow } from '../domain/period';
import type { SellerProgressTimes } from '../domain/seller-sign-ups';
import { RegistryMarketZone } from '../infrastructure/registry-market-zone';
import { syncSellerSignUpsJob } from '../presentation/jobs/sync-seller-sign-ups.job';
import type { SellerSignUpSources, StartedSellerSignUp } from './ports/seller-sign-up-sources';
import type { OpenSellerSignUp, SellerSignUpStore } from './ports/seller-sign-up-store';
import { SyncSellerSignUps } from './use-cases/sync-seller-sign-ups.use-case';
import { ViewMarketplaceSellerSignUps } from './use-cases/view-marketplace-seller-sign-ups.use-case';

// The hourly sync of the seller sign-ups and the funnel's read (seller sign-up 4.2), with fake owners
// and a fake store. The statements are in test/db/seller-sign-up-funnel.db-spec.ts.

const NOW = Temporal.Instant.from('2026-12-26T01:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
const unitOfWork = { run: (_market: unknown, work: () => Promise<unknown>) => work() } as never;
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const NONE: SellerProgressTimes = {
  business: null,
  store: null,
  address: null,
  submitted: null,
  approved: null,
  firstProduct: null,
  firstSale: null,
};

describe.each(TEST_MARKETS)('seller sign-ups in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const context = testCallContext(market, 'system', 'seller-sign-ups-01');
  let open: OpenSellerSignUp[];
  let kept: Map<string, SellerProgressTimes>;
  let copied: StartedSellerSignUp[];
  let newest: Temporal.Instant | null;
  let since: Temporal.Instant[];
  let asked: number[];
  let windows: InstantWindow[];
  let purgedBefore: Temporal.Instant[];
  let logs: jest.SpyInstance;

  const store: SellerSignUpStore = {
    newestStart: () => Promise.resolve(newest),
    keepStarted: (_market, page) => {
      copied.push(...page);
      return Promise.resolve(page.length);
    },
    openAfter: (_market, after, limit) =>
      Promise.resolve(open.filter((row) => after === null || row.signUpId > after).slice(0, limit)),
    firstSales: (_market, sellerIds) =>
      Promise.resolve(new Map(sellerIds.includes(id(2)) ? [[id<'Seller'>(2), NOW]] : [])),
    keepTimes: (_market, signUpId, times) => {
      kept.set(signUpId, times);
      return Promise.resolve();
    },
    purgeStartedBefore: (_market, before) => {
      purgedBefore.push(before);
      return Promise.resolve(3);
    },
    startedIn: (_market, window) => {
      windows.push(window);
      return Promise.resolve({ started: 7, proven: [] });
    },
  };
  const sources: SellerSignUpSources = {
    startedSince: async (_context, from, keep) => {
      since.push(from);
      await keep([
        { signUpId: id(1), startedAt: NOW, emailProvenAt: null, sellerId: null, hadAccount: false },
      ]);
      return ok(undefined);
    },
    progressOf: (_context, sellerIds) => {
      asked.push(sellerIds.length);
      return Promise.resolve(ok(new Map(sellerIds.map((seller) => [seller, { business: NOW }]))));
    },
  };
  const sync = (over: Partial<SellerSignUpSources> = {}) =>
    new SyncSellerSignUps(gate, {
      unitOfWork,
      store,
      sources: { ...sources, ...over },
      clock: new FixedClock(NOW),
    });
  const sellers = (count: number): OpenSellerSignUp[] =>
    Array.from({ length: count }, (_, n) => ({
      signUpId: id(1000 + n),
      sellerId: id<'Seller'>(n + 1),
      times: NONE,
    }));

  beforeEach(() => {
    open = [];
    kept = new Map();
    copied = [];
    newest = null;
    since = [];
    asked = [];
    windows = [];
    purgedBefore = [];
    logs = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('copies what identity still has, then two days before the newest it keeps', async () => {
    await sync().execute(context, {});
    newest = NOW.subtract({ hours: 5 });
    await sync().execute(context, {});
    expect(since).toEqual([NOW.subtract({ hours: 35 * 24 }), NOW.subtract({ hours: 53 })]);
    expect(copied).toHaveLength(2);
    expect(purgedBefore[0]).toEqual(Temporal.Instant.from('2025-10-26T01:00:00Z'));
  });

  it('fills in the sellers without a sale, 100 at a time, and writes only what is new', async () => {
    open = sellers(150);
    open[0] = { ...open[0]!, times: { ...NONE, business: NOW.subtract({ hours: 1 }) } };
    const result = await sync().execute(context, {});
    expect(asked).toEqual([100, 50]);
    expect(result).toEqual(ok({ copied: 1, moved: 149, failed: 0, purged: 3 }));
    expect(kept.has(id(1000))).toBe(false);
    expect(kept.get(id(1001))).toEqual({ ...NONE, business: NOW, firstSale: NOW });
    expect(kept.get(id(1002))).toEqual({ ...NONE, business: NOW });
  });

  it('goes on past an owner that fails, writes nothing of that page, and fails the run', async () => {
    open = sellers(150);
    const failing = sync({
      startedSince: () => Promise.reject(new RangeError('a@example.com')),
      progressOf: (_context, sellerIds) =>
        sellerIds.length === 100
          ? Promise.resolve(err({ code: 'sellers:sellers.unavailable' }))
          : sources.progressOf(context, sellerIds),
    });
    const result = await failing.execute(context, {});
    expect(result).toEqual(ok({ copied: 0, moved: 50, failed: 2, purged: 3 }));
    expect(kept.size).toBe(50);
    const lines = logs.mock.calls.map(([line]) => line as Record<string, unknown>);
    expect(lines.map(({ part, reason }) => [part, reason])).toEqual([
      ['copy', 'threw:RangeError'],
      ['progress', 'sellers:sellers.unavailable'],
    ]);
    expect(JSON.stringify(lines)).not.toMatch(/@|01990000/);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    await expect(syncSellerSignUpsJob(failing).run(context as never)).rejects.toThrow(
      '2 part(s) failed',
    );
  });

  describe('the read', () => {
    const view = () =>
      new ViewMarketplaceSellerSignUps(gate, {
        unitOfWork,
        reader: store,
        zone: new RegistryMarketZone(markets),
        clock: new FixedClock(NOW),
      });
    const admin = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: id<'Account'>(90),
        sessionId: id<'Session'>(91),
        sellerId: null,
      }),
    );

    it('counts the sign-ups started in the Market’s own days', async () => {
      const result = await view().execute(admin, { period: 'today' });
      if (!result.ok) throw new Error('expected an answer');
      expect(result.value.funnel.stages[0]).toMatchObject({ stage: 'started', count: 7 });
      const zone = new RegistryMarketZone(markets).zoneOf(market);
      const day = NOW.toZonedDateTimeISO(zone).startOfDay();
      expect(windows).toEqual([{ from: day.toInstant(), to: day.add({ days: 1 }).toInstant() }]);
    });

    it('is for a platform admin, and a failed read is one refusal', async () => {
      expect(ViewMarketplaceSellerSignUps.access.rule).toEqual({
        kind: 'permissions',
        allOf: ['sellers.seller.view', 'identity.seller-access.view'],
      });
      const other = await view().execute(testCallContext(market, 'system'), { period: 'today' });
      expect(other.ok).toBe(false);
      jest.spyOn(store, 'startedIn').mockImplementation(() => Promise.reject(new Error('down')));
      expect(await view().execute(admin, { period: 'today' })).toEqual(
        err({ code: 'access.unavailable' }),
      );
    });
  });
});
