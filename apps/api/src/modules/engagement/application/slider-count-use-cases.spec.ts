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
import { STOREFRONT_SLIDE_READ } from '../../storefront';
import type { SliderCountDependencies } from './slider-count-flow';
import { FakeLiveSlides, InMemorySliderCounts } from './testing/in-memory-slider-counts';
import { PurgeExpiredSliderCounts } from './use-cases/purge-expired-slider-counts.use-case';
import { RecordSliderEvents } from './use-cases/record-slider-events.use-case';
import { ViewSliderStats } from './use-cases/view-slider-stats.use-case';

// Slider counts (slider PR 4.1) in memory on both Market fixtures: an event is counted only for a
// slide storefront says is on the site now in this Market; identical events of a request count
// once; the screen class keeps its own row; Global Privacy Control counts nothing; the day is the
// UTC day of the Clock; a Market never sees another's counts; counts older than 13 months are
// purged; only an admin holding storefront.slide.read reads them, one entry per asked slider, with
// its slides and days.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-22T23:30:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const HOME = id<'StorefrontSlider'>(0xd1);
const CAMPAIGN = id<'StorefrontSlider'>(0xd2);
const PAUSED = id<'StorefrontSlider'>(0xd3);
const BBQ = id<'StorefrontSlide'>(0xa1);
const SPICE = id<'StorefrontSlide'>(0xa2);
const OFF = id<'StorefrontSlide'>(0xa3);
const SUMMER = id<'StorefrontSlide'>(0xa4);
const ANALYST = id<'Account'>(0xc1);
const EDITOR = id<'Account'>(0xc2);
const quiet = { globalPrivacyControl: false };

describe.each([['AU'], ['ZZ']] as const)('slider counts in market %s', (code) => {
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
        (held && rule.allOf.every((key) => key === STOREFRONT_SLIDE_READ.key));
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
      `sl-${accountId.slice(-4)}-abcd`,
    );

  let clock: FixedClock;
  let counts: InMemorySliderCounts;
  let live: FakeLiveSlides;
  let record: RecordSliderEvents;
  let purge: PurgeExpiredSliderCounts;
  let stats: ViewSliderStats;
  const event = (type: 'impression' | 'click', slideId: string = BBQ, sliderId: string = HOME) => ({
    sliderId,
    slideId,
    type,
  });
  const phone = (events: unknown) => ({ device: 'phone', events, ...quiet });
  const desktop = (events: unknown) => ({ device: 'desktop', events, ...quiet });
  const rows = () => [...counts.rows.values()].filter((row) => row.marketId === code);

  beforeEach(() => {
    clock = new FixedClock(T0);
    counts = new InMemorySliderCounts();
    live = new FakeLiveSlides();
    live.serve(code, HOME, [BBQ, SPICE]);
    live.serve(code, CAMPAIGN, [SUMMER]);
    live.serve(other.marketId, PAUSED, [OFF]);
    const deps: SliderCountDependencies = {
      unitOfWork: new FakeUnitOfWork(),
      sliderCounts: counts,
      liveSlides: live,
      clock,
    };
    record = new RecordSliderEvents(gate, deps);
    purge = new PurgeExpiredSliderCounts(gate, deps);
    stats = new ViewSliderStats(gate, deps);
  });

  it('counts per slide and screen class on the UTC day of the Clock', async () => {
    const result = await record.execute(
      anonymous,
      phone([event('impression'), event('click'), event('impression', SPICE)]),
    );
    expect(result).toEqual({ ok: true, value: { recorded: true } });
    await record.execute(anonymous, desktop([event('impression')]));
    clock.set(Temporal.Instant.from('2026-12-23T00:00:00Z'));
    await record.execute(anonymous, phone([event('click')]));
    expect(
      rows()
        .map((row) => [row.slideId, row.device, row.day, row.impressions, row.clicks])
        .sort((a, b) => String(a).localeCompare(String(b))),
    ).toEqual(
      [
        [BBQ, 'phone', '2026-12-22', 1, 1],
        [SPICE, 'phone', '2026-12-22', 1, 0],
        [BBQ, 'desktop', '2026-12-22', 1, 0],
        [BBQ, 'phone', '2026-12-23', 0, 1],
      ].sort((a, b) => String(a).localeCompare(String(b))),
    );
  });

  it('counts identical events of one request once and asks storefront once', async () => {
    await record.execute(
      anonymous,
      phone([
        event('impression'),
        event('impression'),
        event('click'),
        event('impression', SUMMER, CAMPAIGN),
      ]),
    );
    expect(live.asked).toEqual([[HOME, CAMPAIGN]]);
    expect(rows().map((row) => [row.slideId, row.impressions, row.clicks])).toEqual([
      [BBQ, 1, 1],
      [SUMMER, 1, 0],
    ]);
    expect(counts.calls).toEqual([[`${HOME}|${BBQ}`, `${CAMPAIGN}|${SUMMER}`].sort()]);
  });

  it('skips silently a slide that is not on the site, or not of that slider, and counts the rest', async () => {
    const mixed = await record.execute(
      anonymous,
      phone([
        event('impression', OFF),
        // A live slide named under another slider is not counted.
        event('impression', SUMMER, HOME),
        event('impression', OFF, PAUSED),
        event('impression'),
      ]),
    );
    expect(mixed).toEqual({ ok: true, value: { recorded: true } });
    expect(rows().map((row) => row.slideId)).toEqual([BBQ]);

    const none = await record.execute(anonymous, phone([event('click', OFF, PAUSED)]));
    // The same answer to the route; only the route's own log tells them apart.
    expect(none).toEqual({ ok: true, value: { recorded: false } });
    expect(rows()).toHaveLength(1);
    expect([...counts.rows.values()].every((row) => row.marketId === code)).toBe(true);
  });

  it('counts nothing, and asks storefront nothing, with Global Privacy Control', async () => {
    const result = await record.execute(anonymous, {
      device: 'phone',
      events: [event('impression')],
      globalPrivacyControl: true,
    });
    expect(result).toEqual({ ok: true, value: { recorded: false } });
    expect(counts.rows.size).toBe(0);
    expect(live.asked).toEqual([]);
  });

  it('refuses a malformed body, naming the field and never the value', async () => {
    const result = await record.execute(anonymous, {
      device: 'phone',
      events: [{ sliderId: 'x', slideId: BBQ, type: 'hover', note: 'private' }],
      globalPrivacyControl: true,
    });
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'validation.failed',
        fields: [
          { path: 'events.0', code: 'unknown-field' },
          { path: 'events.0.sliderId', code: 'format' },
          { path: 'events.0.type', code: 'one-of' },
        ],
      },
    });
    expect(
      await record.execute(anonymous, { device: 'tablet', events: [event('click')], ...quiet }),
    ).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'device', code: 'one-of' }] },
    });
    expect(
      (await record.execute(anonymous, { device: undefined, events: [event('click')], ...quiet }))
        .ok,
    ).toBe(false);
    for (const events of [undefined, [], 'x', Array.from({ length: 33 }, () => event('click'))]) {
      expect((await record.execute(anonymous, phone(events))).ok).toBe(false);
    }
    expect(live.asked).toEqual([]);
  });

  it('refuses a request naming more than 6 sliders before asking storefront', async () => {
    const seven = Array.from({ length: 7 }, (_, n) => event('impression', BBQ, id(0xe0 + n)));
    const result = await record.execute(anonymous, phone(seven));
    expect(result).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'events', code: 'too-many-sliders' }] },
    });
    expect(live.asked).toEqual([]);
    expect((await record.execute(anonymous, phone(seven.slice(0, 6)))).ok).toBe(true);
  });

  it('purges counts older than 13 months, in this Market only', async () => {
    const day = (value: string) => Temporal.PlainDate.from(value);
    const one = [{ sliderId: HOME, slideId: BBQ, impressions: 1, clicks: 0 }];
    await counts.increment(market, day('2025-11-21'), 'phone', T0, one);
    await counts.increment(market, day('2025-11-22'), 'phone', T0, one);
    await counts.increment(other, day('2025-11-21'), 'phone', T0, one);
    const result = await purge.execute(system, {});
    expect(result).toEqual({ ok: true, value: { sliderCounts: 1 } });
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
      await counts.increment(market, day('2026-12-21'), 'phone', T0, [
        { sliderId: HOME, slideId: BBQ, impressions: 10, clicks: 2 },
        { sliderId: HOME, slideId: SPICE, impressions: 4, clicks: 1 },
      ]);
      await counts.increment(market, day('2026-12-21'), 'desktop', T0, [
        { sliderId: HOME, slideId: BBQ, impressions: 6, clicks: 0 },
      ]);
      await counts.increment(market, day('2026-12-20'), 'desktop', T0, [
        { sliderId: HOME, slideId: SPICE, impressions: 20, clicks: 3 },
        { sliderId: CAMPAIGN, slideId: SUMMER, impressions: 3, clicks: 0 },
      ]);
      await counts.increment(market, day('2026-11-30'), 'phone', T0, [
        { sliderId: HOME, slideId: BBQ, impressions: 99, clicks: 9 },
      ]);
      await counts.increment(other, day('2026-12-21'), 'phone', T0, [
        { sliderId: PAUSED, slideId: OFF, impressions: 7, clicks: 7 },
      ]);
    });

    it('answers one entry per asked slider, in the order asked, with zeros for none', async () => {
      const result = await stats.execute(
        admin(ANALYST),
        query(`${CAMPAIGN},${HOME},${PAUSED},${CAMPAIGN}`),
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.truncated).toBe(false);
      const [campaign, home, paused] = result.value.sliders;
      expect(campaign).toMatchObject({ sliderId: CAMPAIGN, impressions: 3, clicks: 0 });
      expect(home).toMatchObject({
        sliderId: HOME,
        impressions: 40,
        clicks: 6,
        phone: { impressions: 14, clicks: 3 },
        desktop: { impressions: 26, clicks: 3 },
      });
      // Most seen first, each with its two screen classes.
      expect(home?.slides).toEqual([
        {
          slideId: SPICE,
          impressions: 24,
          clicks: 4,
          phone: { impressions: 4, clicks: 1 },
          desktop: { impressions: 20, clicks: 3 },
        },
        {
          slideId: BBQ,
          impressions: 16,
          clicks: 2,
          phone: { impressions: 10, clicks: 2 },
          desktop: { impressions: 6, clicks: 0 },
        },
      ]);
      expect(home?.days.map((d) => [d.day.toString(), d.impressions, d.clicks])).toEqual([
        ['2026-12-20', 20, 3],
        ['2026-12-21', 20, 3],
      ]);
      // Another Market's counts are never read: zeros, as for a slider never shown.
      expect(paused).toEqual({
        sliderId: PAUSED,
        impressions: 0,
        clicks: 0,
        phone: { impressions: 0, clicks: 0 },
        desktop: { impressions: 0, clicks: 0 },
        slides: [],
        days: [],
      });
      expect(result.value.sliders).toHaveLength(3);
    });

    it('is only for an admin holding storefront.slide.read', async () => {
      expect(await stats.execute(admin(EDITOR), query(HOME))).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect((await stats.execute(anonymous, query(HOME))).ok).toBe(false);
    });

    it('checks the query', async () => {
      const codeOf = async (input: Record<string, unknown>) => {
        const result = await stats.execute(admin(ANALYST), { query: input });
        return result.ok ? 'ok' : result.error;
      };
      expect(await codeOf({ ids: HOME, from: '2026-12-01' })).toMatchObject({
        fields: [{ path: 'to', code: 'required' }],
      });
      expect(await codeOf({ ids: 'x', from: '2026-12-01', to: '2026-12-02' })).toMatchObject({
        fields: [{ path: 'ids', code: 'format' }],
      });
      const many = Array.from({ length: 101 }, (_, n) => id(0x1000 + n)).join(',');
      expect(await codeOf({ ids: many, from: '2026-12-01', to: '2026-12-02' })).toMatchObject({
        fields: [{ path: 'ids', code: 'too-many' }],
      });
      expect(await codeOf({ ids: HOME, from: '2026-12-02', to: '2026-12-01' })).toMatchObject({
        fields: [{ path: 'to', code: 'before-from' }],
      });
      expect(await codeOf({ ids: HOME, from: '2026-08-31', to: '2026-12-01' })).toMatchObject({
        fields: [{ path: 'to', code: 'span-too-long' }],
      });
      expect(
        await codeOf({ ids: HOME, from: '2026-12-01', to: '2026-12-02', page: 'x' }),
      ).toMatchObject({ fields: [{ path: '', code: 'unknown-field' }] });
      expect(
        await codeOf({ ids: [HOME, CAMPAIGN], from: '2026-12-01', to: '2026-12-02' }),
      ).toMatchObject({ fields: [{ path: 'ids', code: 'type' }] });
      const hundred = Array.from({ length: 100 }, (_, n) => id(0x1000 + n)).join(',');
      expect(await codeOf({ ids: hundred, from: '2026-09-01', to: '2026-11-30' })).toBe('ok');
    });
  });
});
