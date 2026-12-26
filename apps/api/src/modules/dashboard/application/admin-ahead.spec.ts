import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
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
import type { ComingUpQuery } from '../../../platform/work-queue/coming-up';
import type { MoneyToSellers } from '../../commission-payouts';
import { adminAheadBody } from '../presentation/admin-ahead.dto';
import { ViewAdminAhead } from './use-cases/view-admin-ahead.use-case';

// The composer of `GET dashboard/admin/ahead` (dashboard plan PR 3), on both Market fixtures: each
// owner is asked only behind its key and in the Market's own days, one failed owner leaves the
// rest standing and says so, the list is one list in time order with the rest counted.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const NOW = Temporal.Instant.from('2026-11-22T01:00:00Z');
const KEYS = {
  money: 'commission-payouts.payout.view',
  campaigns: 'marketing.campaign.view',
  promotions: 'promotions.promotion.view',
  certificates: 'certification.seller-certificate.view',
};
const ALL = Object.values(KEYS);

describe.each(TEST_MARKETS)('the admin dashboard ahead in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const { timezone: zone, defaultCurrency: currency } = markets.get(market.marketId);
  const today = NOW.toZonedDateTimeISO(zone).toPlainDate();
  /** The start of the Market day `days` after today. */
  const dayStart = (days: number) => today.add({ days }).toZonedDateTime(zone).toInstant();

  const context = (population: 'admin' | 'seller' = 'admin'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id(0xa1),
        sessionId: id(0xa2),
        sellerId: population === 'seller' ? id(0xa3) : null,
      }),
    );
  const MONEY: MoneyToSellers = {
    currency,
    onItsWay: { amount: 41_250n, payouts: 3 },
    paid: { amount: 0n, payouts: 0 },
    paidSince: NOW.subtract({ hours: 168 }),
    nextRun: { at: dayStart(2), day: today.add({ days: 2 }), shops: 9 },
  };

  let asked: string[];
  let queries: ComingUpQuery[];
  type Answer = () => Promise<Result<unknown, { code: string }>>;
  const nothing: Answer = () => Promise.resolve(ok({ items: [], total: 0 }));

  function make(keys: readonly string[], answers: Partial<Record<keyof typeof KEYS, Answer>> = {}) {
    const read =
      (owner: keyof typeof KEYS, usual: Answer) => (_: unknown, query: ComingUpQuery) => {
        asked.push(owner);
        if (owner !== 'money') queries.push(query);
        return (answers[owner] ?? usual)() as Promise<never>;
      };
    return new ViewAdminAhead(gate, {
      viewer: {
        describe: () =>
          Promise.resolve(
            ok({
              population: 'admin' as const,
              sellerId: null,
              sellerAccessState: null,
              permissionKeys: keys,
            }),
          ),
      },
      payouts: { moneyToSellers: read('money', () => Promise.resolve(ok(MONEY))) },
      marketing: { campaignsAhead: read('campaigns', nothing) },
      promotions: { promotionsAhead: read('promotions', nothing) },
      certification: { certificatesEnding: read('certificates', nothing) },
      clock: new FixedClock(NOW),
      zoneOf: () => zone,
      timeoutMs: 40,
    });
  }
  async function body(useCase: ViewAdminAhead) {
    const answer = await useCase.execute(context(), {});
    if (!answer.ok) throw new Error(answer.error.code);
    return adminAheadBody(answer.value);
  }
  const campaign = (name: string, at: Temporal.Instant, ends = false) => ({
    kind: ends ? 'campaign-ends' : 'campaign-starts',
    ends,
    at,
    campaignId: id(0xc1),
    name,
  });

  beforeEach(() => {
    asked = [];
    queries = [];
  });

  it('answers the money in the Market currency and an empty list over seven Market days', async () => {
    const answer = await body(make(ALL));
    expect(answer).toEqual({
      generatedAt: NOW.toString(),
      moneyToSellers: {
        status: 'ok',
        onItsWay: { amount: { amountMinor: '41250', currency }, payouts: 3 },
        nextRun: { at: dayStart(2).toString(), day: today.add({ days: 2 }).toString(), shops: 9 },
        paid: { amount: { amountMinor: '0', currency }, payouts: 0 },
        paidSince: NOW.subtract({ hours: 168 }).toString(),
      },
      nextDays: {
        status: 'ok',
        from: today.toString(),
        to: today.add({ days: 6 }).toString(),
        items: [],
        more: 0,
        incomplete: false,
      },
    });
    for (const query of queries) {
      expect([query.now, query.until, query.limit]).toEqual([NOW, dayStart(7), 7]);
    }
  });

  it('keeps an empty next run null', async () => {
    const answer = await body(
      make(ALL, { money: () => Promise.resolve(ok({ ...MONEY, nextRun: null })) }),
    );
    expect(answer.moneyToSellers?.nextRun).toBeNull();
  });

  it('asks each owner only behind its key; a section with no key is null', async () => {
    expect(await body(make([]))).toMatchObject({ moneyToSellers: null, nextDays: null });
    expect(asked).toEqual([]);
    for (const owner of ['money', 'campaigns', 'promotions', 'certificates'] as const) {
      asked = [];
      const answer = await body(make([KEYS[owner]]));
      expect(asked).toEqual([owner]);
      expect(answer.moneyToSellers === null).toBe(owner !== 'money');
      expect(answer.nextDays === null).toBe(owner === 'money');
    }
  });

  it('puts all owners in one list by time, an end at midnight under the day before', async () => {
    const midnight = dayStart(2);
    const answer = await body(
      make(ALL, {
        campaigns: () =>
          Promise.resolve(
            ok({ items: [campaign('Starts', midnight), campaign('Last', dayStart(5))], total: 2 }),
          ),
        promotions: () =>
          Promise.resolve(
            ok({
              items: [
                { kind: 'coupon-ends', ends: true, at: midnight, promotionId: id(0xd1), name: 'C' },
              ],
              total: 1,
            }),
          ),
        certificates: () =>
          Promise.resolve(ok({ items: [{ at: dayStart(1), count: 4 }], total: 1 })),
      }),
    );
    const day = (days: number) => today.add({ days }).toString();
    expect(answer.nextDays?.items).toEqual([
      {
        kind: 'certificates-end',
        at: dayStart(1).toString(),
        day: day(0),
        name: null,
        targetId: null,
        count: 4,
      },
      {
        kind: 'coupon-ends',
        at: midnight.toString(),
        day: day(1),
        name: 'C',
        targetId: id(0xd1),
        count: null,
      },
      {
        kind: 'campaign-starts',
        at: midnight.toString(),
        day: day(2),
        name: 'Starts',
        targetId: id(0xc1),
        count: null,
      },
      expect.objectContaining({ name: 'Last', day: day(5) }),
    ]);
  });

  it('shows seven rows and counts the rest', async () => {
    const items = Array.from({ length: 7 }, (_, n) => campaign(`C${n}`, dayStart(1)));
    const answer = await body(
      make(ALL, {
        campaigns: () => Promise.resolve(ok({ items, total: 11 })),
        certificates: () =>
          Promise.resolve(ok({ items: [{ at: dayStart(1), count: 2 }], total: 1 })),
      }),
    );
    expect(answer.nextDays?.items).toHaveLength(7);
    expect(answer.nextDays?.items?.[0]?.kind).toBe('certificates-end');
    expect(answer.nextDays?.more).toBe(5);
  });

  it.each<[string, Answer]>([
    ['fails', () => Promise.resolve(err({ code: 'access.unavailable' }))],
    ['throws', () => Promise.reject(new Error('down'))],
    ['is late', () => new Promise(() => undefined)],
  ])('says so when an owner %s, never a zero', async (_, broken) => {
    const some = await body(
      make(ALL, {
        promotions: broken,
        campaigns: () => Promise.resolve(ok({ items: [campaign('A', dayStart(1))], total: 1 })),
      }),
    );
    expect(some.moneyToSellers?.status).toBe('ok');
    expect(some.nextDays).toMatchObject({ status: 'ok', incomplete: true, more: 0 });
    expect(some.nextDays?.items).toHaveLength(1);

    const none = await body(
      make(ALL, { money: broken, campaigns: broken, promotions: broken, certificates: broken }),
    );
    expect(none.moneyToSellers).toEqual({ status: 'error' });
    expect(none.nextDays).toEqual({ status: 'error' });
  });

  it('leaves out an owner that refuses the key, without calling the list incomplete', async () => {
    const refused: Answer = () => Promise.resolve(err({ code: 'access.denied' }));
    const answer = await body(make(ALL, { money: refused, promotions: refused }));
    expect(answer.moneyToSellers).toBeNull();
    expect(answer.nextDays).toMatchObject({ status: 'ok', incomplete: false });
  });

  it('refuses a seller and an admin acting as one, asking nobody', async () => {
    const own = context();
    const actingAs = Object.assign(
      Object.create(Object.getPrototypeOf(own) as object) as object,
      own,
      { actor: { ...own.actor, actingAs: { sellerId: id(0xa4) } } },
    ) as CallContext;
    for (const caller of [context('seller'), actingAs]) {
      expect(await make(ALL).execute(caller, {})).toEqual(err({ code: 'access.denied' }));
    }
    expect(asked).toEqual([]);
  });
});
