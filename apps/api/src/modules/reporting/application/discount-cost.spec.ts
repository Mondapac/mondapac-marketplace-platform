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
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { CommissionPayoutsReportingFacade } from '../../commission-payouts';
import type { DiscountCostTotals, PromotionsReportingFacade } from '../../promotions';
import type {
  CodeKind,
  CreditTotals,
  DiscountTotals,
  PromotionTotals,
  RewardTotals,
} from '../domain/discount-cost';
import { windowOf, type DayRange, type InstantWindow } from '../domain/period';
import { FacadeDiscountSources } from '../infrastructure/facade-discount-sources';
import { RegistryMarketZone } from '../infrastructure/registry-market-zone';
import type { DiscountSources } from './ports/discount-sources';
import type { MarketingReader } from './ports/discount-use-store';
import { ViewMarketplaceDiscountCost } from './use-cases/view-marketplace-discount-cost.use-case';

// The discount cost (dashboards v2, phase 2) on both Market fixtures: the read asks promotions for
// the Market days of the period and of the period before (instants in the Market's zone, never
// UTC days), in the Market's currency, under the caller's own context; a platform admin only; a
// refusal of the key passes through and any other failure is unavailable, never a zero cost.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const gate = createUseCaseGate(markets, {
  check: () => Promise.resolve({ allowed: true as const }),
});
const NOW = Temporal.Instant.from('2026-11-22T01:00:00Z');

/** A unit of work that runs the read as it is, and only a read-only one. */
const readOnlyUnit = (): UnitOfWork =>
  ({
    run: (_market: unknown, work: () => Promise<unknown>, options: unknown) => {
      expect(options).toEqual({ readOnly: true });
      return work();
    },
  }) as unknown as UnitOfWork;

const totals = (orders: number, platform: bigint, seller: bigint): DiscountTotals => ({
  kept: { orders, amount: platform + seller, platformShare: platform, sellerShare: seller },
  byKind: [
    {
      kind: 'promotion',
      uses: orders,
      amount: platform + seller,
      platformShare: platform,
      sellerShare: seller,
    },
    { kind: 'first-order', uses: 0, amount: 0n, platformShare: 0n, sellerShare: 0n },
    { kind: 'free-shipping', uses: 0, amount: 0n, platformShare: 0n, sellerShare: 0n },
  ],
  codes: { uses: 0, publicUses: 0, amount: 0n, platformShare: 0n, sellerShare: 0n },
  points: { uses: 0, amount: 0n, platformShare: 0n, sellerShare: 0n },
  released: { orders: 0, amount: 0n, platformShare: 0n, sellerShare: 0n },
  returned: null,
});

const NO_REWARDS: RewardTotals = { allowed: false, orders: 0, uses: 0, amount: 0n };

describe.each(TEST_MARKETS)('the discount cost in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const zone = new RegistryMarketZone(markets);
  const person = (population: 'admin' | 'seller'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id(population === 'admin' ? 0xa1 : 0xb1),
        sessionId: id(0x10a1),
        sellerId: population === 'seller' ? id(0x5e11) : null,
      }),
    );
  const admin = person('admin');

  let asked: { context: CallContext; currency: string; window: InstantWindow }[];
  let answers: DiscountTotals[];
  let sources: DiscountSources;
  /** Null: the older uses are still being read into reporting's own table. */
  let recorded: (DiscountTotals & { promotions?: PromotionTotals[] })[] | null;
  let kinds: Map<string, CodeKind>;
  let askedKeys: (readonly string[])[];
  const codeKinds: DiscountSources['codeKinds'] = (_context, keys) => {
    askedKeys.push(keys);
    return Promise.resolve(ok(kinds));
  };
  let rewards: RewardTotals[];
  let rewardsAsked: { context: CallContext; currency: string; window: InstantWindow }[];
  const rewardsOf: DiscountSources['rewardsOf'] = (context, currency, window) => {
    rewardsAsked.push({ context, currency, window });
    return Promise.resolve(ok(rewards[rewardsAsked.length - 1]!));
  };
  let credits: CreditTotals[];
  let creditsAsked: { context: CallContext; currency: string; window: InstantWindow }[];
  const pointsCreditsOf: DiscountSources['pointsCreditsOf'] = (context, currency, window) => {
    creditsAsked.push({ context, currency, window });
    return Promise.resolve(ok(credits[creditsAsked.length - 1]!));
  };
  let ranges: { currency: string; range: DayRange }[];
  const useCase = () =>
    new ViewMarketplaceDiscountCost(gate, {
      unitOfWork: readOnlyUnit(),
      reader: {
        historyRead: () => Promise.resolve(recorded !== null),
        discountTotals: (_market: unknown, currency: string, range: DayRange) => {
          ranges.push({ currency, range });
          return Promise.resolve({ promotions: [], ...recorded![ranges.length - 1]! });
        },
      } as unknown as MarketingReader,
      sales: {
        dailyTotals: () =>
          Promise.resolve({ days: [{ goodsAmount: 90_000n }, { goodsAmount: 30_000n }] } as never),
      },
      sources,
      zone,
      clock: new FixedClock(NOW),
    });

  beforeEach(() => {
    asked = [];
    recorded = null;
    kinds = new Map();
    askedKeys = [];
    ranges = [];
    rewardsAsked = [];
    rewards = [NO_REWARDS, NO_REWARDS];
    creditsAsked = [];
    credits = [
      { count: 0, amount: 0n },
      { count: 0, amount: 0n },
    ];
    answers = [totals(12, 3_000n, 9_000n), totals(10, 2_000n, 18_000n)];
    sources = {
      codeKinds,
      rewardsOf,
      pointsCreditsOf,
      totalsOf: (context, currency, window) => {
        asked.push({ context, currency, window });
        return Promise.resolve(ok(answers[asked.length - 1]!));
      },
    };
  });

  it('asks the Market days of the period and the period before, in the Market currency, as the caller', async () => {
    const out = await useCase().execute(admin, { period: '7d' });
    if (!out.ok) throw new Error('expected an answer');
    const tz = zone.zoneOf(market);
    expect(asked.map((ask) => ask.window)).toEqual([
      windowOf(out.value.period.current, tz),
      windowOf(out.value.period.previous, tz),
    ]);
    expect(asked.every((ask) => ask.currency === zone.currencyOf(market))).toBe(true);
    expect(asked.every((ask) => ask.context === admin)).toBe(true);
    expect(out.value.currency).toBe(zone.currencyOf(market));
    expect(out.value.cost).toMatchObject({
      status: 'available',
      orders: 12,
      amount: 12_000n,
      platformShare: 3_000n,
      sellerShare: 9_000n,
      platformShareBp: 2500,
      gmvShareBp: 1000,
      returned: null,
      refundsCounted: false,
      previousAmount: 20_000n,
      change: { value: -4000, direction: 'down', state: 'ok' },
    });
  });

  it('sums its own rows of the Market days once the older uses are in, refunds taken off', async () => {
    recorded = [
      { ...totals(8, 1_000n, 5_000n), returned: { orders: 6, amount: 700n } },
      totals(10, 2_000n, 18_000n),
    ];
    const out = await useCase().execute(admin, { period: '7d' });
    if (!out.ok) throw new Error('expected an answer');
    expect(asked).toEqual([]);
    const currency = zone.currencyOf(market);
    expect(ranges).toEqual([
      { currency, range: out.value.period.current },
      { currency, range: out.value.period.previous },
    ]);
    expect(out.value.cost).toMatchObject({
      amount: 6_000n,
      gmvShareBp: 500,
      returned: { orders: 6, amount: 700n },
      refundsCounted: true,
      previousAmount: 20_000n,
    });
  });

  it('gives what came with a code its own row, as promotions tells it', async () => {
    const promotion = (key: string, uses: number, seller: bigint): PromotionTotals => ({
      key,
      uses,
      amount: seller,
      platformShare: 0n,
      sellerShare: seller,
    });
    kinds = new Map([['code', 'public']]);
    recorded = [
      {
        ...totals(12, 0n, 9_000n),
        promotions: [promotion('sale', 6, 5_000n), promotion('code', 6, 4_000n)],
      },
      { ...totals(10, 0n, 9_000n), promotions: [promotion('old', 10, 9_000n)] },
    ];
    const out = await useCase().execute(admin, { period: '7d' });
    expect(askedKeys).toEqual([['sale', 'code', 'old']]);
    if (!out.ok || out.value.cost.status !== 'available') throw new Error('expected an answer');
    expect(out.value.cost.amount).toBe(9_000n);
    expect(out.value.cost.byKind.map((row) => [row.kind, row.uses, row.amount])).toEqual([
      ['promotion', 6, 5_000n],
      ['first-order', 0, 0n],
      ['free-shipping', 0, 0n],
      ['coupon', 6, 4_000n],
    ]);
    sources = { ...sources, codeKinds: () => Promise.resolve(err({ code: 'access.unavailable' })) };
    ranges = [];
    // Without that answer the split would be a guess, so the section fails.
    expect(await useCase().execute(admin, { period: '7d' })).toEqual(
      err({ code: 'access.unavailable' }),
    );
  });

  it('adds the commission rewards of the same days, asked as the caller, or fails', async () => {
    rewards = [
      { allowed: true, orders: 6, uses: 7, amount: 1_000n },
      { allowed: true, orders: 5, uses: 5, amount: 500n },
    ];
    const out = await useCase().execute(admin, { period: '7d' });
    if (!out.ok || out.value.cost.status !== 'available') throw new Error('expected an answer');
    expect(rewardsAsked).toEqual(asked);
    expect(rewardsAsked).toHaveLength(2);
    expect(out.value.cost).toMatchObject({
      orders: 12,
      amount: 13_000n,
      platformShare: 4_000n,
      previousAmount: 20_500n,
    });
    expect(out.value.cost.byKind.at(-1)).toMatchObject({ kind: 'seller-referral', uses: 7 });
    for (const failing of [1, 2]) {
      let call = 0;
      sources = {
        ...sources,
        totalsOf: () => Promise.resolve(ok(answers[0]!)),
        rewardsOf: () => {
          call += 1;
          return Promise.resolve(
            call === failing ? err({ code: 'access.unavailable' }) : ok(rewards[0]!),
          );
        },
      };
      // A total without them would be too low and look right.
      expect(await useCase().execute(admin, { period: '7d' })).toEqual(
        err({ code: 'access.unavailable' }),
      );
    }
  });

  it('puts what was taken with points in a row of its own: coupons used and credits given', async () => {
    const promotion = (key: string, uses: number, platform: bigint): PromotionTotals => ({
      key,
      uses,
      amount: platform,
      platformShare: platform,
      sellerShare: 0n,
    });
    kinds = new Map([
      ['code', 'generated'],
      ['rewards', 'points'],
    ]);
    recorded = [
      {
        ...totals(20, 9_000n, 0n),
        promotions: [
          promotion('sale', 8, 5_000n),
          promotion('code', 6, 3_000n),
          promotion('rewards', 6, 1_000n),
        ],
      },
      totals(10, 9_000n, 0n),
    ];
    credits = [
      { count: 7, amount: 700n },
      { count: 1, amount: 100n },
    ];
    const out = await useCase().execute(admin, { period: '7d' });
    if (!out.ok || out.value.cost.status !== 'available') throw new Error('expected an answer');
    const tz = zone.zoneOf(market);
    expect(creditsAsked).toEqual(
      [out.value.period.current, out.value.period.previous].map((range) => ({
        context: admin,
        currency: zone.currencyOf(market),
        window: windowOf(range, tz),
      })),
    );
    expect(out.value.cost).toMatchObject({ amount: 9_700n, previousAmount: 9_100n });
    expect(out.value.cost.byKind.map((row) => [row.kind, row.uses, row.amount])).toEqual([
      ['promotion', 8, 5_000n],
      ['first-order', 0, 0n],
      ['free-shipping', 0, 0n],
      ['coupon', 6, 3_000n],
      ['points-reward', 13, 1_700n],
    ]);
    for (const code of ['access.denied', 'access.unavailable'] as const) {
      sources = { ...sources, pointsCreditsOf: () => Promise.resolve(err({ code })) };
      ranges = [];
      // A total without them would be too low and look right.
      expect(await useCase().execute(admin, { period: '7d' })).toEqual(err({ code }));
    }
  });

  it('asks the literal instants of the Market days, never the UTC days', async () => {
    await useCase().execute(admin, { period: '7d' });
    const tz = zone.zoneOf(market);
    // 7d at NOW is 16 to 22 November against 9 to 15 November, each from local midnight.
    const midnight = (date: string) =>
      Temporal.PlainDate.from(date).toZonedDateTime({ timeZone: tz }).toInstant();
    expect(asked.map((ask) => ask.window)).toEqual([
      { from: midnight('2026-11-16'), to: midnight('2026-11-23') },
      { from: midnight('2026-11-09'), to: midnight('2026-11-16') },
    ]);
    if (tz === 'Australia/Brisbane') {
      expect(asked[0]!.window).toEqual({
        from: Temporal.Instant.from('2026-11-15T14:00:00Z'),
        to: Temporal.Instant.from('2026-11-22T14:00:00Z'),
      });
    }
  });

  it('answers unavailable when only the period before fails, never a change against zero', async () => {
    sources = {
      codeKinds,
      rewardsOf,
      pointsCreditsOf,
      totalsOf: (context, currency, window) => {
        asked.push({ context, currency, window });
        return asked.length === 1
          ? Promise.resolve(ok(answers[0]!))
          : Promise.resolve(err({ code: 'access.unavailable' }));
      },
    };
    expect(await useCase().execute(admin, { period: '7d' })).toEqual({
      ok: false,
      error: { code: 'access.unavailable' },
    });
  });

  it('refuses a seller and an acting-as admin before asking promotions', async () => {
    expect((await useCase().execute(person('seller'), { period: '7d' })).ok).toBe(false);
    const actingAs = Object.assign(
      Object.create(Object.getPrototypeOf(admin) as object) as object,
      admin,
      { actor: { ...admin.actor, actingAs: { sellerId: id(0x5e12) } } },
    ) as typeof admin;
    expect(await useCase().execute(actingAs, { period: '7d' })).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(asked).toEqual([]);
  });

  it('passes the owner’s refusal through and answers unavailable on a failure, never a zero cost', async () => {
    sources = {
      codeKinds,
      rewardsOf,
      pointsCreditsOf,
      totalsOf: () => Promise.resolve(err({ code: 'access.denied' })),
    };
    expect(await useCase().execute(admin, { period: '7d' })).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    sources = {
      codeKinds,
      rewardsOf,
      pointsCreditsOf,
      totalsOf: () => Promise.resolve(err({ code: 'access.unavailable' })),
    };
    expect(await useCase().execute(admin, { period: '7d' })).toEqual({
      ok: false,
      error: { code: 'access.unavailable' },
    });
    sources = {
      codeKinds,
      rewardsOf,
      pointsCreditsOf,
      totalsOf: () => Promise.reject(new TypeError('down')),
    };
    expect(await useCase().execute(admin, { period: '7d' })).toEqual({
      ok: false,
      error: { code: 'access.unavailable' },
    });
  });

  it('refuses a custom range that ends after the Market today', async () => {
    const out = await useCase().execute(admin, {
      period: { from: '2026-11-20', to: '2026-12-30' } as never,
    });
    expect(out.ok).toBe(false);
    expect(asked).toEqual([]);
  });
});

describe('the adapter of the discount cost', () => {
  const noLedger: Pick<CommissionPayoutsReportingFacade, 'commissionRewardCost'> = {
    commissionRewardCost: () => Promise.reject(new Error('not asked')),
  };
  const noWallet = { pointsCreditCost: () => Promise.reject(new Error('not asked')) };
  const market = testMarketContext('AU', PLATFORM_TENANT_ID);
  const system = testCallContext(market, 'system');
  const window = {
    from: Temporal.Instant.from('2026-11-15T14:00:00Z'),
    to: Temporal.Instant.from('2026-11-22T14:00:00Z'),
  };
  const promotionsTotals: DiscountCostTotals = {
    kept: { orders: 3, amount: 900n, platformShare: 400n, sellerShare: 500n },
    byKind: [
      { kind: 'PROMOTION', uses: 2, amount: 600n, platformShare: 100n, sellerShare: 500n },
      { kind: 'FIRST_ORDER', uses: 1, amount: 300n, platformShare: 300n, sellerShare: 0n },
      { kind: 'FREE_SHIPPING', uses: 0, amount: 0n, platformShare: 0n, sellerShare: 0n },
    ],
    codes: { uses: 1, publicUses: 1, amount: 200n, platformShare: 0n, sellerShare: 200n },
    points: { uses: 1, amount: 100n, platformShare: 100n, sellerShare: 0n },
    released: { orders: 0, amount: 0n, platformShare: 0n, sellerShare: 0n },
  };

  it('asks promotions with the caller’s context and names the kinds the dashboard way', async () => {
    const calls: unknown[] = [];
    const promotions: Pick<PromotionsReportingFacade, 'discountCost' | 'codePromotions'> = {
      codePromotions: () => Promise.reject(new Error('not asked')),
      discountCost: (context, request) => {
        calls.push({ context, request });
        return Promise.resolve(ok(promotionsTotals));
      },
    };
    const out = await new FacadeDiscountSources(promotions, noLedger, noWallet).totalsOf(
      system,
      'AUD',
      window,
    );
    expect(calls).toEqual([{ context: system, request: { window, currency: 'AUD' } }]);
    expect(out.ok && out.value.byKind.map((row) => row.kind)).toEqual([
      'promotion',
      'first-order',
      'free-shipping',
    ]);
    expect(out.ok && out.value.kept).toEqual(promotionsTotals.kept);
    expect(out.ok && out.value.codes).toEqual(promotionsTotals.codes);
    expect(out.ok && out.value.points).toEqual(promotionsTotals.points);
  });

  it('asks which promotions need a code 5,000 at a time', async () => {
    const asked: number[] = [];
    const keys = Array.from({ length: 5_001 }, (_, n) => `key-${n}`);
    const of = (failing: boolean) =>
      new FacadeDiscountSources(
        {
          discountCost: () => Promise.reject(new Error('not asked')),
          codePromotions: (_context, request) => {
            asked.push(request.keys.length);
            return Promise.resolve(
              failing
                ? err({ code: 'promotions.unavailable' as const })
                : ok(new Map([[request.keys[0]!, 'public' as const]])),
            );
          },
        },
        noLedger,
        noWallet,
      ).codeKinds(system, keys);
    const out = await of(false);
    expect(asked).toEqual([5_000, 1]);
    expect(out.ok && [...out.value.keys()]).toEqual(['key-0', 'key-5000']);
    expect(await of(true)).toEqual(err({ code: 'access.unavailable' }));
  });

  it('keeps a refusal of the key and turns every other failure into unavailable', async () => {
    const answering = (error: { code: string }) =>
      new FacadeDiscountSources(
        {
          codePromotions: () => Promise.reject(new Error('not asked')),
          discountCost: () => Promise.resolve(err(error) as never),
        },
        noLedger,
        noWallet,
      ).totalsOf(system, 'AUD', window);
    expect(await answering({ code: 'access.denied' })).toEqual(err({ code: 'access.denied' }));
    for (const code of ['validation.failed', 'promotions.unavailable', 'access.unavailable']) {
      expect(await answering({ code })).toEqual(err({ code: 'access.unavailable' }));
    }
  });

  it('asks the ledger for the rewards of the window and names its failures the same way', async () => {
    const calls: unknown[] = [];
    const none = {
      discountCost: () => Promise.reject(new Error('not asked')),
      codePromotions: () => Promise.reject(new Error('not asked')),
    };
    const given = { allowed: true, orders: 1, uses: 2, amount: 300n };
    const answering = (answer: unknown) =>
      new FacadeDiscountSources(
        none,
        {
          commissionRewardCost: (context, request) => {
            calls.push({ context, request });
            return Promise.resolve(answer as never);
          },
        },
        noWallet,
      ).rewardsOf(system, 'AUD', window);
    expect(await answering(ok(given))).toEqual(ok(given));
    expect(calls).toEqual([{ context: system, request: { window, currency: 'AUD' } }]);
    expect(await answering(err({ code: 'access.denied' }))).toEqual(err({ code: 'access.denied' }));
    expect(await answering(err({ code: 'validation.failed' }))).toEqual(
      err({ code: 'access.unavailable' }),
    );
  });

  it('asks the wallet for the credits given for points and names its failures the same way', async () => {
    const calls: unknown[] = [];
    const none = {
      discountCost: () => Promise.reject(new Error('not asked')),
      codePromotions: () => Promise.reject(new Error('not asked')),
    };
    const answering = (answer: unknown) =>
      new FacadeDiscountSources(none, noLedger, {
        pointsCreditCost: (context, request) => {
          calls.push({ context, request });
          return Promise.resolve(answer as never);
        },
      }).pointsCreditsOf(system, 'AUD', window);
    const given = ok({ count: 2, amount: 300n });
    expect(await answering(given)).toEqual(given);
    expect(calls).toEqual([{ context: system, request: { window, currency: 'AUD' } }]);
    expect(await answering(err({ code: 'access.denied' }))).toEqual(err({ code: 'access.denied' }));
    expect(await answering(err({ code: 'validation.failed' }))).toEqual(
      err({ code: 'access.unavailable' }),
    );
  });
});
