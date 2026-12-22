import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AccessDeclaration } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { STOREFRONT_SHOWCASE_READ } from '../../storefront';
import type { ShowcaseCountDependencies } from './showcase-count-flow';
import { FakeLiveShowcases, InMemoryShowcaseCounts } from './testing/in-memory-showcase-counts';
import { PurgeExpiredShowcaseCounts } from './use-cases/purge-expired-showcase-counts.use-case';
import { RecordShowcaseEvents } from './use-cases/record-showcase-events.use-case';
import { ViewShowcaseStats } from './use-cases/view-showcase-stats.use-case';

// Showcase counts (showcases phase 5) in memory on both Market fixtures: an event is counted only
// for a showcase storefront says is live now in this Market; identical events of a request count
// once; Global Privacy Control counts nothing; the day is the UTC day of the Clock; a Market never
// sees another's counts; counts older than 13 months are purged; only an admin holding
// storefront.showcase.read reads them, one entry per asked showcase.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-22T23:30:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const DEALS = id<'StorefrontShowcase'>(0xd1);
const BEST = id<'StorefrontShowcase'>(0xd2);
const PAUSED = id<'StorefrontShowcase'>(0xd3);
const ANALYST = id<'Account'>(0xc1);
const EDITOR = id<'Account'>(0xc2);
const quiet = { globalPrivacyControl: false };

describe.each([['AU'], ['ZZ']] as const)('showcase counts in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const anonymous = testCallContext(market, 'anonymous');
  const system = testCallContext(market, 'system');
  const gate = createUseCaseGate(markets, {
    check: (context: CallContext, declaration: AccessDeclaration) => {
      const actor = context.actor;
      const held = actor.kind === 'authenticated' && actor.accountId === ANALYST;
      const rule = declaration.rule;
      const allowed =
        rule.kind !== 'permissions' ||
        (held && rule.allOf.every((key) => key === STOREFRONT_SHOWCASE_READ.key));
      return Promise.resolve(
        allowed ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
      );
    },
  });
  const admin = (accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
      `sc-${accountId.slice(-4)}-abcd`,
    );

  let clock: FixedClock;
  let counts: InMemoryShowcaseCounts;
  let live: FakeLiveShowcases;
  let record: RecordShowcaseEvents;
  let purge: PurgeExpiredShowcaseCounts;
  let stats: ViewShowcaseStats;
  const event = (
    type: 'impression' | 'click' | 'cart-add',
    showcaseId: string = DEALS,
    fallback?: boolean,
  ) => ({
    showcaseId,
    type,
    ...(fallback === undefined ? {} : { fallback }),
  });
  const rows = () => [...counts.rows.values()].filter((row) => row.marketId === code);

  beforeEach(() => {
    clock = new FixedClock(T0);
    counts = new InMemoryShowcaseCounts();
    live = new FakeLiveShowcases();
    live.serve(code, [DEALS, BEST]);
    live.serve(other.marketId, [DEALS, BEST, PAUSED]);
    const deps: ShowcaseCountDependencies = {
      unitOfWork: new FakeUnitOfWork(),
      showcaseCounts: counts,
      liveShowcases: live,
      clock,
    };
    record = new RecordShowcaseEvents(gate, deps);
    purge = new PurgeExpiredShowcaseCounts(gate, deps);
    stats = new ViewShowcaseStats(gate, deps);
  });

  it('counts impressions and clicks per showcase on the UTC day of the Clock', async () => {
    const result = await record.execute(anonymous, {
      events: [event('impression'), event('click'), event('impression', BEST)],
      ...quiet,
    });
    expect(result).toEqual({ ok: true, value: { recorded: true } });
    expect(rows().map((row) => [row.showcaseId, row.impressions, row.clicks, row.day])).toEqual([
      [DEALS, 1, 1, '2026-12-22'],
      [BEST, 1, 0, '2026-12-22'],
    ]);

    await record.execute(anonymous, { events: [event('impression')], ...quiet });
    clock.set(Temporal.Instant.from('2026-12-23T00:00:00Z'));
    await record.execute(anonymous, { events: [event('click')], ...quiet });
    expect(
      rows()
        .filter((row) => row.showcaseId === DEALS)
        .map((row) => [row.day, row.impressions, row.clicks]),
    ).toEqual([
      ['2026-12-22', 2, 1],
      ['2026-12-23', 0, 1],
    ]);
  });

  it('counts cart adds and fallback impressions as their own numbers, never with a person', async () => {
    const result = await record.execute(anonymous, {
      events: [
        event('impression', DEALS, true),
        event('impression', BEST, false),
        event('impression', BEST, true), // the same showcase again in one request: the first wins
        event('cart-add'),
        event('cart-add', DEALS, undefined),
      ],
      ...quiet,
    });
    expect(result).toEqual({ ok: true, value: { recorded: true } });
    // A fallback impression is an impression too; the same event twice in a request counts once.
    expect(
      rows().map((row) => [row.showcaseId, row.impressions, row.fallbackImpressions, row.cartAdds]),
    ).toEqual([
      [DEALS, 1, 1, 1],
      [BEST, 1, 0, 0],
    ]);
    const read = await stats.execute(admin(ANALYST), {
      query: { ids: `${DEALS},${BEST}`, from: '2026-12-22', to: '2026-12-22' },
    });
    expect(read.ok && read.value.showcases.map((s) => [s.cartAdds, s.fallbackImpressions])).toEqual(
      [
        [1, 1],
        [0, 0],
      ],
    );
  });

  it('refuses a fallback flag that is not a boolean or is on anything but an impression', async () => {
    for (const bad of [
      { showcaseId: DEALS, type: 'click', fallback: true },
      { showcaseId: DEALS, type: 'cart-add', fallback: true },
      { showcaseId: DEALS, type: 'impression', fallback: 'yes' },
    ]) {
      const result = await record.execute(anonymous, { events: [bad], ...quiet });
      expect(result.ok).toBe(false);
    }
    expect(rows()).toEqual([]);
    // A click with fallback: false is harmless and counts as a click.
    expect(
      (await record.execute(anonymous, { events: [event('click', DEALS, false)], ...quiet })).ok,
    ).toBe(true);
  });

  it('counts identical events of one request once and asks storefront once', async () => {
    await record.execute(anonymous, {
      events: [event('impression'), event('impression'), event('click'), event('click', BEST)],
      ...quiet,
    });
    expect(live.asked).toEqual([[DEALS, BEST]]);
    expect(rows().map((row) => [row.showcaseId, row.impressions, row.clicks])).toEqual([
      [DEALS, 1, 1],
      [BEST, 0, 1],
    ]);
    expect(counts.calls).toEqual([[DEALS, BEST].sort()]);
  });

  it('skips a showcase that is not live here, silently, and counts the rest', async () => {
    const mixed = await record.execute(anonymous, {
      events: [event('impression', PAUSED), event('impression')],
      ...quiet,
    });
    expect(mixed).toEqual({ ok: true, value: { recorded: true } });
    expect(rows().map((row) => row.showcaseId)).toEqual([DEALS]);

    const none = await record.execute(anonymous, {
      events: [event('click', PAUSED)],
      ...quiet,
    });
    // The same answer to the route; only the route's own log tells them apart.
    expect(none).toEqual({ ok: true, value: { recorded: false } });
    expect(rows()).toHaveLength(1);
    expect([...counts.rows.values()].every((row) => row.marketId === code)).toBe(true);
  });

  it('counts nothing, and asks storefront nothing, with Global Privacy Control', async () => {
    const result = await record.execute(anonymous, {
      events: [event('impression')],
      globalPrivacyControl: true,
    });
    expect(result).toEqual({ ok: true, value: { recorded: false } });
    expect(counts.rows.size).toBe(0);
    expect(live.asked).toEqual([]);
  });

  it('refuses a malformed body, naming the field and never the value', async () => {
    const result = await record.execute(anonymous, {
      events: [{ showcaseId: 'x', type: 'hover', note: 'private' }],
      globalPrivacyControl: true,
    });
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'validation.failed',
        fields: [
          { path: 'events.0', code: 'unknown-field' },
          { path: 'events.0.showcaseId', code: 'format' },
          { path: 'events.0.type', code: 'one-of' },
        ],
      },
    });
    for (const events of [undefined, [], 'x', Array.from({ length: 17 }, () => event('click'))]) {
      expect((await record.execute(anonymous, { events, ...quiet })).ok).toBe(false);
    }
    expect(live.asked).toEqual([]);
  });

  it('refuses a request naming more than 8 showcases before asking storefront', async () => {
    const nine = Array.from({ length: 9 }, (_, n) => event('impression', id(0xe0 + n)));
    const result = await record.execute(anonymous, { events: nine, ...quiet });
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'validation.failed',
        fields: [{ path: 'events', code: 'too-many-showcases' }],
      },
    });
    expect(live.asked).toEqual([]);
    const eight = nine.slice(0, 8);
    expect((await record.execute(anonymous, { events: eight, ...quiet })).ok).toBe(true);
  });

  it('purges counts older than 13 months, in this Market only', async () => {
    const day = (value: string) => Temporal.PlainDate.from(value);
    const one = [
      { showcaseId: DEALS, impressions: 1, clicks: 0, cartAdds: 0, fallbackImpressions: 0 },
    ];
    await counts.increment(market, day('2025-11-21'), T0, one);
    await counts.increment(market, day('2025-11-22'), T0, one);
    await counts.increment(other, day('2025-11-21'), T0, one);
    const result = await purge.execute(system, {});
    expect(result).toEqual({ ok: true, value: { showcaseCounts: 1 } });
    expect(rows().map((row) => row.day)).toEqual(['2025-11-22']);
    expect([...counts.rows.values()].filter((row) => row.marketId !== code)).toHaveLength(1);
    expect((await purge.execute(anonymous, {})).ok).toBe(false);
  });

  describe('admin read', () => {
    const query = (ids: string, from = '2026-12-01', to = '2026-12-31') => ({
      query: { ids, from, to },
    });
    const day = (value: string) => Temporal.PlainDate.from(value);

    beforeEach(async () => {
      await counts.increment(market, day('2026-12-21'), T0, [
        { showcaseId: DEALS, impressions: 10, clicks: 2, cartAdds: 0, fallbackImpressions: 0 },
      ]);
      await counts.increment(market, day('2026-12-20'), T0, [
        { showcaseId: DEALS, impressions: 5, clicks: 1, cartAdds: 0, fallbackImpressions: 0 },
        { showcaseId: BEST, impressions: 3, clicks: 0, cartAdds: 0, fallbackImpressions: 0 },
      ]);
      await counts.increment(market, day('2026-11-30'), T0, [
        { showcaseId: DEALS, impressions: 99, clicks: 9, cartAdds: 0, fallbackImpressions: 0 },
      ]);
      await counts.increment(other, day('2026-12-21'), T0, [
        { showcaseId: PAUSED, impressions: 7, clicks: 7, cartAdds: 0, fallbackImpressions: 0 },
      ]);
    });

    it('answers one entry per asked showcase, in the order asked, with zeros for none', async () => {
      const result = await stats.execute(
        admin(ANALYST),
        query(`${BEST},${DEALS},${PAUSED},${BEST}`),
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.truncated).toBe(false);
      expect(
        result.value.showcases.map((s) => [
          s.showcaseId,
          s.impressions,
          s.clicks,
          s.days.map((d) => d.day.toString()),
        ]),
      ).toEqual([
        [BEST, 3, 0, ['2026-12-20']],
        [DEALS, 15, 3, ['2026-12-20', '2026-12-21']],
        // Another Market's counts are never read: zeros, as for a showcase never shown.
        [PAUSED, 0, 0, []],
      ]);
    });

    it('is only for an admin holding storefront.showcase.read', async () => {
      expect(await stats.execute(admin(EDITOR), query(DEALS))).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect((await stats.execute(anonymous, query(DEALS))).ok).toBe(false);
    });

    it('checks the query', async () => {
      const codeOf = async (input: Record<string, unknown>) => {
        const result = await stats.execute(admin(ANALYST), { query: input });
        return result.ok ? 'ok' : result.error;
      };
      expect(await codeOf({ ids: DEALS, from: '2026-12-01' })).toMatchObject({
        fields: [{ path: 'to', code: 'required' }],
      });
      expect(await codeOf({ ids: 'x', from: '2026-12-01', to: '2026-12-02' })).toMatchObject({
        fields: [{ path: 'ids', code: 'format' }],
      });
      expect(
        await codeOf({ ids: `${DEALS},`, from: '2026-12-01', to: '2026-12-02' }),
      ).toMatchObject({ fields: [{ path: 'ids', code: 'format' }] });
      const many = Array.from({ length: 101 }, (_, n) => id(0x1000 + n)).join(',');
      expect(await codeOf({ ids: many, from: '2026-12-01', to: '2026-12-02' })).toMatchObject({
        fields: [{ path: 'ids', code: 'too-many' }],
      });
      expect(await codeOf({ ids: DEALS, from: '2026-12-02', to: '2026-12-01' })).toMatchObject({
        fields: [{ path: 'to', code: 'before-from' }],
      });
      expect(await codeOf({ ids: DEALS, from: '2026-08-31', to: '2026-12-01' })).toMatchObject({
        fields: [{ path: 'to', code: 'span-too-long' }],
      });
      expect(
        await codeOf({ ids: DEALS, from: '2026-12-01', to: '2026-12-02', page: 'x' }),
      ).toMatchObject({ fields: [{ path: '', code: 'unknown-field' }] });
      expect(
        await codeOf({ ids: [DEALS, BEST], from: '2026-12-01', to: '2026-12-02' }),
      ).toMatchObject({ fields: [{ path: 'ids', code: 'type' }] });
      const hundred = Array.from({ length: 100 }, (_, n) => id(0x1000 + n)).join(',');
      expect(await codeOf({ ids: hundred, from: '2026-09-01', to: '2026-11-30' })).toBe('ok');
    });
  });
});
