import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { everyTaxTopicOpen, MemoryPromotionsSetting } from '../../../../test/support/promotions-fakes';
import { nonSystemCallers, openGate } from '../../../../test/support/system-only-denial';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ConfigPromotionsPolicy } from '../infrastructure/config-promotions-policy';
import type { CouponFiguresDependencies } from './coupon-figures-flow';
import type { EndedWindow, EndsBy } from './ports/coupon-figures.reader';
import type { CodePromotion } from './ports/coupon-list.reader';
import { ListCodePromotions } from './use-cases/list-code-promotions.use-case';
import { ViewCouponFigures } from './use-cases/view-coupon-figures.use-case';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';

// The reads of the Coupons card (marketing plan PR 1.6) in memory, on both Market fixtures: which
// promotions each count is asked about, what is left out while coupons are off, who may ask and who
// may hear about apologies. The queries are in test/db/promotions-coupon-figures.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const NOW = Temporal.Instant.from('2026-11-22T01:00:00Z');
const FROM = Temporal.Instant.from('2026-11-15T14:00:00Z');
const TO = Temporal.Instant.from('2026-11-22T14:00:00Z');
const days = (n: number) => NOW.add({ hours: 24 * n });

describe.each(TEST_MARKETS)('the coupon figures of promotions in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const callers = nonSystemCallers(code);
  const admin = callers['admin']!;
  const currency = markets.get(market.marketId).defaultCurrency;
  const request = { window: { from: FROM, to: TO }, currency };

  let taxRuling: boolean;
  let mayView: boolean;
  let settings: MemoryPromotionsSetting;
  let all: CodePromotion[];
  let asked: {
    ended: EndedWindow[];
    ready: { ids: readonly string[]; endsBy: EndsBy }[];
    kinds: (readonly string[])[];
    apologies: number;
  };
  let deps: CouponFiguresDependencies;

  const promotion = (n: number, over: object = {}): CodePromotion =>
    ({
      record: {
        id: id<'Promotion'>(n),
        type: 'BATCH_CODE',
        status: 'ACTIVE',
        testMode: false,
        maxTotalUses: null,
        budgetMinor: null,
        startsAt: days(-60),
        endsAt: null,
        ...over,
      },
      usage: { usesCount: 0, spentMinor: 0n, sellerShareMinor: 0n, platformShareMinor: 0n },
    }) as unknown as CodePromotion;

  beforeEach(() => {
    taxRuling = true;
    mayView = true;
    settings = new MemoryPromotionsSetting();
    settings.row = { status: 'active' } as never;
    all = [
      promotion(1),
      promotion(2, { endsAt: days(3) }),
      promotion(3, { endsAt: days(-2) }),
      promotion(4, { endsAt: days(-30) }),
      promotion(5, { status: 'PAUSED' }),
      promotion(6, { startsAt: days(1) }),
      promotion(7, { testMode: true }),
      promotion(8, { type: 'CART_CODE', endsAt: days(-2) }),
      // Ends later today: inside the period, but not ended yet.
      promotion(9, { endsAt: NOW.add({ hours: 5 }) }),
      // Taken with points: they belong to the points (marketing plan PR 6.3), in no count here.
      promotion(10, { systemPurpose: 'POINTS_REWARD' }),
    ];
    asked = { ended: [], ready: [], kinds: [], apologies: 0 };
    const config = new ConfigPromotionsPolicy(markets, new FakeTaxTopics());
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      policy: {
        openTopics: everyTaxTopicOpen,
        settings: (target: typeof market) => {
          const own = config.settings(target);
          return own === null
            ? null
            : { ...own, rules: { ...own.rules, gstRulingConfirmed: taxRuling } };
        },
      },
      settings,
      clock: new FixedClock(NOW),
      couponList: { codePromotions: () => Promise.resolve(all) },
      viewProbe: { execute: () => Promise.resolve({ ok: mayView }) },
      couponFigures: {
        codeKinds: (_market: unknown, ids: readonly string[]) => {
          asked.kinds.push(ids);
          return Promise.resolve(new Map([[ids[0], 'public']]));
        },
        countEndedUnused: (_market: unknown, ended: EndedWindow) => {
          asked.ended.push(ended);
          return Promise.resolve(38);
        },
        countReady: (_market: unknown, ids: readonly string[], endsBy: EndsBy) => {
          asked.ready.push({ ids, endsBy });
          return Promise.resolve({ ready: 410, endingSoon: 52 });
        },
        apologyUses: () => {
          asked.apologies += 1;
          return Promise.resolve([{ orderId: id<'Order'>(1), key: id(1), amount: 500n }]);
        },
      },
    } as unknown as CouponFiguresDependencies;
  });

  const figures = (context = admin, input: unknown = request) =>
    new ViewCouponFigures(openGate(), deps).execute(context, input as never);
  const kinds = (keys: unknown, context = admin) =>
    new ListCodePromotions(openGate(), deps).execute(context, { keys } as never);

  it('asks each count about the right promotions, and never about a public or a test code', async () => {
    expect(await figures()).toEqual(
      ok({
        endedUnused: 38,
        now: { ready: 410, endingSoon: 52 },
        apologyUses: [{ orderId: id(1), key: id(1), amount: 500n }],
      }),
    );
    const [ended] = asked.ended;
    expect(ended).toEqual({
      from: FROM,
      to: NOW,
      endsWithin: [id(3)],
      endsLater: [1, 2, 3, 5, 6, 9].map((n) => id(n)),
    });
    const active = [1, 2, 9].map((n) => id(n));
    const zone = new ConfigPromotionsPolicy(markets, new FakeTaxTopics()).settings(market)!.timeZone;
    expect(asked.ready).toEqual([
      {
        ids: active,
        endsBy: {
          at: NOW.toZonedDateTimeISO(zone).add({ days: 7 }).toInstant(),
          promotionIds: [id(2), id(9)],
        },
      },
    ]);
  });

  it('asks up to the end of a period that is over', async () => {
    await figures(admin, { ...request, window: { from: days(-6), to: days(-1) } });
    expect(asked.ended[0]).toMatchObject({ from: days(-6), to: days(-1) });
  });

  it.each(['the tax ruling is missing', 'promotions are off'])(
    'has nothing of now while %s, and still tells the past',
    async (why) => {
      if (why === 'promotions are off') settings.row = { status: 'off' } as never;
      else taxRuling = false;
      const out = await figures();
      expect(out.ok && out.value).toMatchObject({ endedUnused: 38, now: null });
      expect(asked.ready).toEqual([]);
      expect(asked.apologies).toBe(1);
    },
  );

  it('does not read the apologies for a caller who may not see coupons', async () => {
    mayView = false;
    const out = await figures();
    expect(out.ok && out.value.apologyUses).toBeNull();
    expect(asked.apologies).toBe(0);
  });

  it('answers how the promotions among the keys are used', async () => {
    const out = await kinds(['first-order', 'free-shipping:metro', id(1), id(1), id(2)]);
    expect(out.ok && [...out.value]).toEqual([[id(1), 'public']]);
    expect(asked.kinds).toEqual([[id(1), id(2)]]);
    for (const keys of [undefined, 'x', Array.from({ length: 5_001 }, () => 'x')]) {
      expect(await kinds(keys)).toEqual(err({ code: 'validation.failed' }));
    }
  });

  it('refuses a bad window, and everybody but an admin acting as themselves', async () => {
    for (const window of [
      { from: TO, to: FROM },
      { from: FROM, to: FROM },
      { from: FROM, to: FROM.add({ hours: 24 * 401 }) },
      { from: '2026-11-15', to: TO },
    ]) {
      expect(await figures(admin, { ...request, window })).toEqual(
        err({ code: 'validation.failed' }),
      );
    }
    for (const [name, caller] of Object.entries(callers)) {
      if (name === 'admin') continue;
      expect((await figures(caller)).ok).toBe(false);
      expect((await kinds([id(1)], caller)).ok).toBe(false);
    }
    expect(asked).toEqual({ ended: [], ready: [], kinds: [], apologies: 0 });
  });

  it('is unavailable when the store fails, never a zero', async () => {
    const down = () => Promise.reject(new TypeError('down'));
    deps = {
      ...deps,
      couponFigures: { ...deps.couponFigures, countEndedUnused: down, codeKinds: down },
    };
    const unavailable = err({ code: 'promotions.unavailable' });
    expect(await figures()).toEqual(unavailable);
    expect(await kinds([id(1)])).toEqual(unavailable);
  });
});
