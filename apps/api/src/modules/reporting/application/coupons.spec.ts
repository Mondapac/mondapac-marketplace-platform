import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import type { CouponFigures } from '../../promotions';
import type { DiscountTotals, PromotionTotals } from '../domain/discount-cost';
import { windowOf } from '../domain/period';
import { RegistryMarketZone } from '../infrastructure/registry-market-zone';
import type { MarketingReader } from './ports/discount-use-store';
import type { MarketingSourceFailure } from './ports/marketing-sources';
import {
  ViewMarketplaceCoupons,
  type CouponsDependencies,
} from './use-cases/view-marketplace-coupons.use-case';

// The Coupons card of Analytics > Marketing (marketing plan PR 1.6) on both Market fixtures: the uses
// and the cost of the coupons row, promotions asked for the period's days under the caller's own
// context, the apologies counted from the same rows as the cost, and a failure never a zero.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const PERIOD = { period: '7d' } as const;
const ZERO = { amount: 0n, platformShare: 0n, sellerShare: 0n };

describe.each(TEST_MARKETS)('the coupons of Analytics > Marketing in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const zone = new RegistryMarketZone(markets);
  const gate = createUseCaseGate(markets, {
    check: () => Promise.resolve({ allowed: true as const }),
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

  const promotion = (key: string, uses: number, amount: bigint): PromotionTotals => ({
    key,
    uses,
    amount,
    platformShare: amount,
    sellerShare: 0n,
  });
  const codes = { uses: 7, publicUses: 0, amount: 70n, platformShare: 70n, sellerShare: 0n };
  const apologyUses = [
    { orderId: id<'Order'>(1), key: 'coupons', amount: 500n },
    { orderId: id<'Order'>(2), key: 'coupons', amount: 500n },
  ];

  let historyRead: boolean;
  let figures: Result<CouponFigures, MarketingSourceFailure>;
  let asked: { figures: unknown[]; uses: unknown[] };
  let deps: CouponsDependencies;

  beforeEach(() => {
    historyRead = true;
    figures = ok({ endedUnused: 38, now: { ready: 410, endingSoon: 52 }, apologyUses });
    asked = { figures: [], uses: [] };
    let range = 0;
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      reader: {
        historyRead: () => Promise.resolve(historyRead),
        discountTotals: () => {
          range += 1;
          return Promise.resolve({
            promotions:
              range === 1
                ? [
                    promotion('sale', 50, 9_000n),
                    promotion('public', 28, 400n),
                    promotion('coupons', 64, 600n),
                    // Taken with points: a row of its own, never on this card.
                    promotion('rewards', 12, 700n),
                  ]
                : [promotion('coupons', 46, 600n)],
          } as never);
        },
        costOfUses: (_market: unknown, ...rest: unknown[]) => {
          asked.uses.push(rest);
          return Promise.resolve({ uses: 6, amount: 95n });
        },
      } as unknown as MarketingReader,
      sources: {
        rewardsOf: () => Promise.reject(new Error('not asked')),
        pointsCreditsOf: () => Promise.reject(new Error('not asked')),
        codeKinds: () =>
          Promise.resolve(
            ok(
              new Map([
                ['public', 'public'] as const,
                ['coupons', 'generated'] as const,
                ['rewards', 'points'] as const,
              ]),
            ),
          ),
        totalsOf: () =>
          Promise.resolve(
            ok({
              kept: { ...ZERO, orders: 0 },
              byKind: [],
              codes,
              points: { ...ZERO, uses: 9 },
              released: { ...ZERO, orders: 0 },
              returned: null,
            } satisfies DiscountTotals),
          ),
      },
      coupons: {
        couponFigures: (context, currency, window) => {
          asked.figures.push({ context, currency, window });
          return Promise.resolve(figures);
        },
      },
      zone,
      clock: new FixedClock(Temporal.Instant.from('2026-11-22T01:00:00Z')),
    };
  });

  const read = (context: CallContext = admin) =>
    new ViewMarketplaceCoupons(gate, deps).execute(context, PERIOD);

  it('takes the uses and the cost of the coupons row and the counts of promotions', async () => {
    const out = await read();
    if (!out.ok) throw new Error('expected an answer');
    const currency = zone.currencyOf(market);
    const { current } = out.value.period;
    expect(asked.figures).toEqual([
      { context: admin, currency, window: windowOf(current, zone.zoneOf(market)) },
    ]);
    expect(asked.uses).toEqual([[currency, current, apologyUses]]);
    expect(out.value).toMatchObject({ currency, endsSoonDays: 7 });
    expect(out.value.coupons).toEqual({
      status: 'available',
      uses: 92,
      publicUses: 28,
      previousUses: 46,
      change: { value: 10_000, direction: 'up', state: 'ok' },
      amount: 1_000n,
      endedUnused: 38,
      apology: { uses: 6, amount: 95n },
      now: { ready: 410, endingSoon: 52 },
      refundsCounted: true,
    });
  });

  it('takes the totals of promotions while the older uses are being read', async () => {
    historyRead = false;
    const out = await read();
    expect(asked.uses).toEqual([]);
    expect(out.ok && out.value.coupons).toMatchObject({
      uses: 7,
      amount: 70n,
      apology: { uses: 2, amount: null },
      refundsCounted: false,
    });
  });

  it('leaves the apologies out when promotions does', async () => {
    figures = ok({ endedUnused: 0, now: null, apologyUses: null });
    const out = await read();
    expect(asked.uses).toEqual([]);
    expect(out.ok && out.value.coupons).toMatchObject({ uses: 92, apology: null, now: null });
  });

  it('refuses a seller, passes a refusal through and is unavailable on a failure', async () => {
    expect(await read(person('seller'))).toEqual(err({ code: 'access.denied' }));
    expect(asked.figures).toEqual([]);
    for (const failure of ['access.denied', 'access.unavailable'] as const) {
      figures = err({ code: failure });
      expect(await read()).toEqual(err({ code: failure }));
    }
    deps = {
      ...deps,
      coupons: { couponFigures: () => Promise.reject(new TypeError('down')) },
    };
    expect(await read()).toEqual(err({ code: 'access.unavailable' }));
  });
});
