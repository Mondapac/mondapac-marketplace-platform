import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeDrafting } from '../../../../../test/support/drafting-fakes';
import { noRunOnce } from '../../../../../test/support/fake-run-once';
import {
  configStoreHoursLimits,
  inMemoryStoreHours,
} from '../../../../../test/support/store-hours-fakes';
import { InMemoryCounters } from '../../../../../test/support/sellers-submit-fakes';
import { expectSystemOnly } from '../../../../../test/support/system-only-denial';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import type { ContentFilter } from '../../../../platform/content-filter/content-filter';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { addBusinessMinutes, isWithinBusinessHours } from '../../../ordering/domain/acceptance';
import {
  addOpenMinutes,
  isStoreOpenAt,
  weekOfBusinessHours,
  type WeeklyPeriod,
} from '../../domain/store-schedule';
import { HmacRateCounterKeys } from '../../infrastructure/hmac-rate-counter-keys';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { MarketHours } from '../ports/market-hours';
import { NO_STORE_HOURS, type StoredStoreHours } from '../ports/store-hours.repository';
import { StoreHoursRead } from './store-hours-read.use-case';
import { StoreHoursSave } from './store-hours-save.use-case';
import { StoreSchedulesSystem } from './store-schedules-system.use-case';
import type { LaterOrderMethods } from '../ports/later-order-methods';
import { STORE_OPENINGS_MAX, StoreOpeningsRead } from './store-openings.use-case';
import { StoreSchedules } from './store-schedules.use-case';

// A store's hours in memory (ADR-0064), in both Market fixtures. PostgreSQL, with two saves at
// once, is covered by test/db/seller-store-hours.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const BUSINESS_HOURS = { days: [1, 2, 3, 4, 5], open: '09:00', close: '17:00' };
const MARKET_HOURS: MarketHours = {
  enabled: true,
  week: weekOfBusinessHours(BUSINESS_HOURS)!,
  acceptanceMinutes: 480,
};
const EVENINGS: readonly WeeklyPeriod[] = [5, 6].map((startDay) => ({
  startDay,
  startMinute: 1080,
  lengthMinutes: 480,
}));

describe.each(TEST_MARKETS)("a store's opening hours in market %s", (code) => {
  const market = testMarketContext(code, 'default');
  const zone = markets.get(market.marketId).timezone;
  const closedDaysMax = markets.get(market.marketId).sellers!.storeHours.closedDaysMax;
  const clock = new FixedClock(Temporal.Instant.from('2027-01-05T02:00:00Z'));
  const today = clock.now().toZonedDateTimeISO(zone).toPlainDate();
  const day = (ahead: number) => today.add({ days: ahead }).toString();
  const ids = new SequenceIdGenerator(clock);
  let zones: Map<string, string>;
  let rows: Map<string, StoredStoreHours>;
  let marketHours: MarketHours | null;
  let audits: AuditEntry[];
  let broken: boolean;
  let damaged: Set<string>;
  let read: StoreHoursRead;
  let save: StoreHoursSave;
  let schedules: StoreSchedules;
  let openings: StoreOpeningsRead;
  let later: Map<Id<'Seller'>, LaterOrderMethods> | null | 'broken';
  let laterAsked: (readonly string[])[];
  let schedulesSystem: StoreSchedulesSystem;
  let me: Id<'Seller'>;
  let mine: CallContext;

  const contextOf = (sellerId: Id<'Seller'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId,
      }),
    );
  const sent = (over: object = {}) => ({
    expectedVersion: 0,
    week: EVENINGS,
    specialDays: [],
    ...over,
  });

  beforeAll(() => {
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
  });
  afterAll(() => jest.restoreAllMocks());
  beforeEach(() => {
    me = ids.next<'Seller'>();
    mine = contextOf(me);
    zones = new Map([[me, zone]]);
    rows = new Map();
    marketHours = MARKET_HOURS;
    audits = [];
    broken = false;
    damaged = new Set();
    later = new Map();
    laterAsked = [];
    const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
    // A refused unit rolls back, as the real one does.
    const unitOfWork: UnitOfWork = {
      run: async (_market, work) => {
        const before = new Map(rows);
        const result = await work();
        if (!result.ok) rows = before;
        return result;
      },
      runOnce: noRunOnce,
    };
    const storeHours = inMemoryStoreHours(
      () => rows,
      () => broken,
      () => [],
      damaged,
    );
    const deps = {
      ...new FakeDrafting().ports,
      unitOfWork,
      storeHours,
      storeHoursLimits: configStoreHoursLimits(markets),
      marketHours: { read: () => Promise.resolve(marketHours) },
      revisions: {
        approvedZones: (_market: unknown, sellerIds: readonly Id<'Seller'>[]) =>
          Promise.resolve(
            new Map(
              sellerIds.flatMap((id) =>
                zones.has(id) ? [[id, { operatingTimezone: zones.get(id)! }] as const] : [],
              ),
            ),
          ),
      } as unknown as BusinessFileRevisionRepository,
      clock,
    };
    read = new StoreHoursRead(gate, deps);
    schedules = new StoreSchedules(gate, deps);
    openings = new StoreOpeningsRead(gate, {
      ...deps,
      laterMethods: {
        of: (_context, sellerIds) => {
          laterAsked.push(sellerIds);
          if (later === 'broken') return Promise.reject(new Error('shipping'));
          return Promise.resolve(later as ReadonlyMap<Id<'Seller'>, LaterOrderMethods> | null);
        },
      },
    });
    schedulesSystem = new StoreSchedulesSystem(gate, deps);
    save = new StoreHoursSave(gate, {
      ...deps,
      audit: {
        record: (_context, entry) => {
          audits.push(entry);
          return Promise.resolve();
        },
      },
      counters: new InMemoryCounters(),
      counterKeys: new HmacRateCounterKeys(new Uint8Array(32).fill(7)),
      claimCheck: {
        flagged: (_context, texts) =>
          Promise.resolve({ ok: true, value: texts.map(({ text }) => text.includes('certified')) }),
        terms: () => Promise.resolve({ ok: true, value: [] }),
      },
      contentFilter: {
        problems: (_market: unknown, fields: Record<string, string>) =>
          Object.entries(fields)
            .filter(([, text]) => text.includes('rude'))
            .map(([path]) => ({ path, code: 'blocked-term' })),
      } as unknown as ContentFilter,
      localesPolicy: { locales: () => ({ defaultLocale: 'en', supportedLocales: ['en'] }) },
    });
  });

  const refusal = async (input: object) => {
    const result = await save.execute(mine, input);
    if (result.ok) throw new Error('was saved');
    expect(audits).toEqual([]);
    return 'fields' in result.error ? result.error.fields : result.error.code;
  };

  it("follows the Market's week until the store saves its own", async () => {
    expect(await read.execute(mine, {})).toMatchObject({
      ok: true,
      value: { version: 0, zone, week: null, marketWeek: MARKET_HOURS.week, specialDays: [] },
    });
  });

  it("carries the Market's switch, and the holidays of the store's zone from today on", async () => {
    const answer = await read.execute(mine, {});
    if (!answer.ok) throw new Error(answer.error.code);
    const all = markets.get(market.marketId).sellers!.specialDayCalendar;
    const last = day(markets.get(market.marketId).sellers!.storeHours.daysAheadMax);
    const expected = all.holidays.filter(
      ({ date, zones: of }) => of.includes(zone) && date >= day(0) && date <= last,
    );
    expect(answer.value.enabled).toBe(true);
    expect(answer.value.calendar.occasions).toEqual(all.occasions);
    expect(answer.value.calendar.holidays.map(({ date }) => date.toString())).toEqual(
      expected.map(({ date }) => date),
    );
    expect(expected.length).toBeGreaterThan(0);

    zones.set(me, 'Pacific/Chatham');
    expect(await read.execute(mine, {})).toMatchObject({ value: { calendar: { holidays: [] } } });
    marketHours = { ...MARKET_HOURS, enabled: false };
    expect(await read.execute(mine, {})).toMatchObject({ value: { enabled: false } });
  });

  it('saves nothing while store hours are off in the Market', async () => {
    marketHours = { ...MARKET_HOURS, enabled: false };
    expect(await refusal(sent())).toBe('store-hours.switched-off');
    expect(rows.size).toBe(0);
  });

  it("fails the pages of a store whose own rows are damaged, never shows the Market's hours", async () => {
    damaged.add(me);
    const unavailable = { ok: false, error: { code: 'sellers.unavailable' } };
    expect(await read.execute(mine, {})).toEqual(unavailable);
    expect(await save.execute(mine, sent())).toEqual(unavailable);
  });

  it('saves the hours whole and audits them as numbers, the label only as changed', async () => {
    const specialDays = [
      { date: day(3), periods: [], label: 'Family day' },
      { date: day(4), periods: [{ startMinute: 600, lengthMinutes: 120 }], label: null },
    ];
    const saved = await save.execute(mine, sent({ specialDays }));
    expect(saved).toMatchObject({ ok: true, value: { version: 1, week: EVENINGS } });
    expect(await read.execute(mine, {})).toEqual(saved);
    const number = (ahead: number) => Number(day(ahead).replaceAll('-', ''));
    expect(audits).toMatchObject([
      {
        action: 'sellers.store-hours.changed',
        targetId: me,
        before: { followsMarket: true, week: [], closedDates: [], specialPeriods: [] },
        after: {
          followsMarket: false,
          week: [510_800_480, 610_800_480],
          closedDates: [number(3)],
          specialPeriods: [number(4) * 100_000_000 + 6_000_120],
          labelsChanged: true,
        },
      },
    ]);
    expect(JSON.stringify(audits)).not.toContain('Family day');
  });

  it('goes back to the Market with null, and keeps the special days it is sent', async () => {
    await save.execute(mine, sent());
    const specialDays = [{ date: day(2), periods: [], label: null }];
    const saved = await save.execute(mine, { expectedVersion: 1, week: null, specialDays });
    expect(saved).toMatchObject({ value: { version: 2, week: null, specialDays: [{}] } });
  });

  it('writes and audits nothing when nothing changed', async () => {
    await save.execute(mine, sent());
    audits = [];
    const again = await save.execute(mine, sent({ expectedVersion: 1 }));
    expect(again).toMatchObject({ value: { version: 1 } });
    expect(audits).toEqual([]);
  });

  it('refuses a stale version, also a first save', async () => {
    await save.execute(mine, sent());
    audits = [];
    expect(await refusal(sent({ week: null }))).toBe('conflict.stale');
    expect(await refusal(sent({ expectedVersion: 7 }))).toBe('conflict.stale');
  });

  it('refuses an empty week, a claim and a blocked word, each by its path', async () => {
    expect(await refusal(sent({ week: [] }))).toEqual([{ path: 'week', code: 'no-open-day' }]);
    const labelled = (label: string) => ({ date: day(3), periods: [], label });
    const specialDays = [{ date: day(9), periods: [], label: null }, labelled('certified day')];
    expect(await refusal(sent({ specialDays }))).toEqual([
      { path: 'specialDays.1.label', code: 'claim-term' },
    ]);
    expect(await refusal(sent({ specialDays: [labelled('rude')] }))).toEqual([
      { path: 'specialDays.0.label', code: 'blocked-term' },
    ]);
  });

  it('refuses hours that run into the special day after them', async () => {
    const saturday = (6 - today.dayOfWeek + 7) % 7 || 7;
    const early = { date: day(saturday), periods: [{ startMinute: 60, lengthMinutes: 60 }] };
    expect(await refusal(sent({ specialDays: [{ ...early, label: null }] }))).toEqual([
      { path: 'specialDays.0', code: 'overlap-day-before' },
    ]);
    expect(rows.size).toBe(0);
  });

  it("refuses closed special days in a row past the Market's closing limit", async () => {
    const closed = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ date: day(i + 1), periods: [], label: null }));
    const everyDay = [1, 2, 3, 4, 5, 6, 7].map((startDay) => ({
      startDay,
      startMinute: 540,
      lengthMinutes: 480,
    }));
    const over = sent({ week: everyDay, specialDays: closed(closedDaysMax + 1) });
    expect(await refusal(over)).toEqual([{ path: 'specialDays', code: 'closed-too-long' }]);
    const most = sent({ week: everyDay, specialDays: closed(closedDaysMax) });
    expect(await save.execute(mine, most)).toMatchObject({ ok: true });
  });

  it("refuses hours in which the Market's acceptance time does not fit", async () => {
    const week = [{ startDay: 1, startMinute: 540, lengthMinutes: 5 }];
    expect(await refusal(sent({ week }))).toEqual([{ path: 'week', code: 'too-little-open-time' }]);
  });

  it("keeps yesterday's special day while its evening may run, out of sight of the page", async () => {
    const yesterday = today.subtract({ days: 1 });
    const evening = {
      date: yesterday,
      periods: [{ startMinute: 1200, lengthMinutes: 900 }],
      label: null,
    };
    const older = { ...evening, date: yesterday.subtract({ days: 1 }) };
    rows.set(me, {
      ...NO_STORE_HOURS,
      version: 1,
      hoursVersion: 1,
      specialDays: [older, evening],
    });
    const saved = await save.execute(mine, sent({ expectedVersion: 1 }));
    expect(saved).toMatchObject({ ok: true, value: { specialDays: [] } });
    // The day before it is only history, and a save never takes history away.
    expect(rows.get(me)!.specialDays).toEqual([older, evening]);
  });

  it.each([
    ['the Market settings', () => (marketHours = null)],
    ['the approved zone', () => zones.clear()],
    ['the database', () => (broken = true)],
  ])('is unavailable, never a guess, without %s', async (_name, breakIt) => {
    breakIt();
    const unavailable = { ok: false, error: { code: 'sellers.unavailable' } };
    expect(await read.execute(mine, {})).toEqual(unavailable);
    expect(await save.execute(mine, sent())).toEqual(unavailable);
    expect(rows.size).toBe(0);
  });

  describe('the schedules other modules read', () => {
    const system = testCallContext(market, 'system');

    it('gives every id its own answer', async () => {
      const [follower, unapproved, badZone] = [
        ids.next<'Seller'>(),
        ids.next<'Seller'>(),
        ids.next<'Seller'>(),
      ];
      zones.set(follower, zone);
      zones.set(badZone, 'Mars/Olympus');
      await save.execute(mine, sent());
      const asked = { sellerIds: [me, follower, unapproved, badZone] };
      const answer = await schedules.execute(mine, asked);
      if (!answer.ok) throw new Error(answer.error.code);
      expect(answer.value.get(me)).toMatchObject({
        kind: 'schedule',
        schedule: { zone, weekOf: 'store', week: EVENINGS, version: 1 },
      });
      expect(answer.value.get(follower)).toMatchObject({
        kind: 'schedule',
        schedule: { weekOf: 'market', week: MARKET_HOURS.week, version: 0 },
      });
      expect(answer.value.get(unapproved)).toEqual({ kind: 'no-approved-seller' });
      expect(answer.value.get(badZone)).toEqual({ kind: 'unreadable' });
      expect(await schedulesSystem.execute(system, asked)).toEqual(answer);
      await expectSystemOnly(code, (context) => schedulesSystem.execute(context, asked));
    });

    it('answers for the other stores when the rows of one are damaged', async () => {
      const other = ids.next<'Seller'>();
      zones.set(other, zone);
      damaged.add(other);
      const answer = await schedules.execute(mine, { sellerIds: [other, me] });
      if (!answer.ok) throw new Error(answer.error.code);
      expect(answer.value.get(other)).toEqual({ kind: 'unreadable' });
      expect(answer.value.get(me)).toMatchObject({ kind: 'schedule' });
      const shown = await openings.execute(mine, { sellerIds: [other, me] });
      expect(shown.ok && shown.value.stores.map(({ sellerId }) => sellerId)).toEqual([me]);
    });

    it('fails whole when the Market or the read fails, and refuses more than 100 ids', async () => {
      marketHours = null;
      const unavailable = { ok: false, error: { code: 'sellers.unavailable' } };
      expect(await schedules.execute(mine, { sellerIds: [me] })).toEqual(unavailable);
      marketHours = MARKET_HOURS;
      broken = true;
      expect(await schedules.execute(mine, { sellerIds: [me] })).toEqual(unavailable);
      const many = Array.from({ length: 101 }, () => ids.next<'Seller'>());
      expect(await schedules.execute(mine, { sellerIds: many })).toMatchObject({
        error: { code: 'validation.failed' },
      });
    });

    it('tells buyers of the stores it knows, and of no other id', async () => {
      const unknown = ids.next<'Seller'>();
      const visitor = testCallContext(market, 'anonymous', 'openings-anon-abcdef');
      const answer = await openings.execute(visitor, { sellerIds: [unknown, me] });
      if (!answer.ok) throw new Error(answer.error.code);
      expect(answer.value).toMatchObject({ enabled: true, asOf: clock.now() });
      expect(answer.value.stores.map(({ sellerId }) => sellerId)).toEqual([me]);
      expect(answer.value.stores[0]).toMatchObject({ zone, week: MARKET_HOURS.week });
    });

    it('says whether a closed store takes orders for later, by what it offers', async () => {
      const other = ids.next<'Seller'>();
      zones.set(other, zone);
      rows.set(me, {
        ...NO_STORE_HOURS,
        closedDays: {
          id: ids.next(),
          firstDate: today,
          lastDate: today.add({ days: 2 }),
          message: null,
        },
      } as StoredStoreHours);
      const saysOf = async (offered: typeof later) => {
        later = offered;
        const answer = await openings.execute(mine, { sellerIds: [me, other] });
        if (!answer.ok) throw new Error(answer.error.code);
        expect(answer.value.stores.map(({ sellerId }) => sellerId)).toEqual([me, other]);
        expect(answer.value.stores[1]!.takesOrdersForLater).toBeNull();
        return answer.value.stores[0]!.takesOrdersForLater;
      };
      const offers = (pickup: boolean, scheduledDaysAhead: number | null) =>
        new Map([[me, { pickup, scheduledDaysAhead }]]);
      expect(await saysOf(offers(false, null))).toBe(false);
      expect(await saysOf(offers(true, null))).toBe(true);
      expect(await saysOf(offers(false, 7))).toBe(true);
      // Opens again after the last day a window may be picked for.
      expect(await saysOf(offers(false, 2))).toBe(false);
      // Not known: the hours are still told.
      expect(await saysOf(new Map())).toBeNull();
      expect(await saysOf(null)).toBeNull();
      expect(await saysOf('broken')).toBeNull();
      expect(laterAsked).toEqual(Array.from({ length: 7 }, () => [me]));

      rows.delete(me);
      laterAsked = [];
      expect(await saysOf(offers(true, 7))).toBeNull();
      expect(laterAsked).toEqual([]);
    });

    it('tells buyers nothing while store hours are off, without reading a store', async () => {
      marketHours = { ...MARKET_HOURS, enabled: false };
      broken = true;
      expect(await openings.execute(mine, { sellerIds: [me] })).toEqual({
        ok: true,
        value: { enabled: false, asOf: clock.now(), stores: [] },
      });
    });

    it('refuses buyers no or too many ids, and answers unavailable when a read fails', async () => {
      const many = Array.from({ length: STORE_OPENINGS_MAX + 1 }, () => ids.next<'Seller'>());
      for (const sellerIds of [[], many, ['x']]) {
        expect(await openings.execute(mine, { sellerIds })).toMatchObject({
          error: { code: 'validation.failed' },
        });
      }
      broken = true;
      const unavailable = { ok: false, error: { code: 'sellers.unavailable' } };
      expect(await openings.execute(mine, { sellerIds: [me] })).toEqual(unavailable);
      marketHours = null;
      expect(await openings.execute(mine, { sellerIds: [me] })).toEqual(unavailable);
    });

    it("counts a store on the Market's week exactly as ordering counts today", async () => {
      const answer = await schedules.execute(mine, { sellerIds: [me] });
      const found = answer.ok ? answer.value.get(me) : undefined;
      if (found?.kind !== 'schedule') throw new Error('no schedule');
      // Two weeks in steps of 97 minutes: nights, weekends and both edges of a day.
      for (let step = 0; step < 208; step += 1) {
        const at = clock.now().add({ minutes: step * 97 });
        expect(isStoreOpenAt(found.schedule, at)).toBe(
          isWithinBusinessHours(at, BUSINESS_HOURS, zone),
        );
        expect(addOpenMinutes(found.schedule, at, 600)).toEqual(
          addBusinessMinutes(at, 600, BUSINESS_HOURS, zone),
        );
      }
    });
  });
});
