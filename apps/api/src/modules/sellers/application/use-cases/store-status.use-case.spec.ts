import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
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
import { HmacRateCounterKeys } from '../../infrastructure/hmac-rate-counter-keys';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { StoredStoreHours } from '../ports/store-hours.repository';
import type { StoreOpenOrder } from '../ports/store-open-orders';
import { StoreClosingPreview } from './store-closing-preview.use-case';
import { StoreClosingSave } from './store-closing-save.use-case';
import { StoreHoursSave } from './store-hours-save.use-case';
import { StoreSchedules } from './store-schedules.use-case';
import { StoreStatusEnd } from './store-status-end.use-case';
import { StoreStatusRead } from './store-status-read.use-case';
import { StoreStatusSetShort } from './store-status-set.use-case';
import { ViewStoreHoursUseCase } from './view-store-hours.use-case';
import type { PastPause } from '../../domain/store-pauses';

// A store's status in memory (ADR-0064), in both Market fixtures. The store has no hours of its own,
// so it follows the Market's week: every day, 9:00 to 17:00.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const WEEK = [1, 2, 3, 4, 5, 6, 7].map((startDay) => ({
  startDay,
  startMinute: 540,
  lengthMinutes: 480,
}));
const ORDER: StoreOpenOrder = {
  reference: 'MP-AAAA-BBBB-1',
  deliveryMethod: 'pickup',
  deliveryWindow: null,
  accepted: true,
  ready: false,
};

describe.each(TEST_MARKETS)('the status of a store in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const { timezone: zone, sellers } = markets.get(market.marketId);
  const limits = sellers!.storeHours;
  const today = Temporal.PlainDate.from('2027-01-05');
  const day = (ahead: number) => today.add({ days: ahead }).toString();
  const at = (ahead: number, time: string) =>
    today
      .add({ days: ahead })
      .toZonedDateTime({ timeZone: zone, plainTime: Temporal.PlainTime.from(time) })
      .toInstant();
  let clock: FixedClock;
  let ids: SequenceIdGenerator;
  let rows: Map<string, StoredStoreHours>;
  let pauses: PastPause[];
  let approved: boolean;
  let enabled: boolean;
  let orders: StoreOpenOrder[] | null;
  let spans: { from: Temporal.Instant; to: Temporal.Instant }[];
  let audits: AuditEntry[];
  let me: Id<'Seller'>;
  let mine: CallContext;
  let uses: ReturnType<typeof build>;

  function build() {
    const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
    const unitOfWork: UnitOfWork = {
      run: async (_market, work) => {
        const before = new Map(rows);
        const result = await work();
        if (!result.ok) rows = before;
        return result;
      },
      runOnce: noRunOnce,
    };
    const deps = {
      ...new FakeDrafting().ports,
      unitOfWork,
      storeHours: inMemoryStoreHours(
        () => rows,
        () => false,
        () => pauses,
      ),
      storeHoursLimits: configStoreHoursLimits(markets),
      marketHours: {
        read: () => Promise.resolve({ enabled, week: WEEK, acceptanceMinutes: 480 }),
      },
      revisions: {
        approvedZones: () =>
          Promise.resolve(new Map(approved ? [[me, { operatingTimezone: zone }]] : [])),
      } as unknown as BusinessFileRevisionRepository,
      clock,
      ids,
      audit: {
        record: (_context: CallContext, entry: AuditEntry) => {
          audits.push(entry);
          return Promise.resolve();
        },
      },
      counters: new InMemoryCounters(),
      counterKeys: new HmacRateCounterKeys(new Uint8Array(32).fill(7)),
      openOrders: {
        between: (_context: CallContext, span: (typeof spans)[number]) => {
          spans.push(span);
          return Promise.resolve(orders === null ? null : { orders, more: false });
        },
      },
      claimCheck: {
        flagged: (_context: CallContext, texts: readonly { readonly text: string }[]) =>
          Promise.resolve(ok(texts.map(({ text }) => text.includes('certified')))),
        terms: () => Promise.resolve(ok([])),
      },
      contentFilter: { problems: () => [] } as unknown as ContentFilter,
      localesPolicy: { locales: () => ({ defaultLocale: 'en', supportedLocales: ['en'] }) },
    };
    return {
      read: new StoreStatusRead(gate, deps),
      set: new StoreStatusSetShort(gate, deps),
      end: new StoreStatusEnd(gate, deps),
      preview: new StoreClosingPreview(gate, deps),
      close: new StoreClosingSave(gate, deps),
      hours: new StoreHoursSave(gate, deps),
      schedules: new StoreSchedules(gate, deps),
      admin: new ViewStoreHoursUseCase(gate, deps),
    };
  }

  beforeAll(() => {
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
  });
  afterAll(() => jest.restoreAllMocks());
  beforeEach(() => {
    clock = new FixedClock(at(0, '10:00'));
    ids = new SequenceIdGenerator(clock);
    me = ids.next<'Seller'>();
    mine = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: me,
      }),
    );
    rows = new Map();
    pauses = [];
    approved = true;
    enabled = true;
    orders = [];
    spans = [];
    audits = [];
    uses = build();
  });

  const pause = (minutes: number | null, reason = 'short-staffed') =>
    uses.set.execute(mine, { kind: 'paused', minutes, reason });
  const status = async () => {
    const read = await uses.read.execute(mine, {});
    if (!read.ok) throw new Error(read.error.code);
    return read.value;
  };
  async function close(first: number, last: number, message: string | null = null) {
    const dates = { firstDate: day(first), lastDate: day(last) };
    const preview = await uses.preview.execute(mine, dates);
    if (!preview.ok) return preview;
    const { confirmation } = preview.value;
    return uses.close.execute(mine, { ...dates, message, confirmation });
  }

  it('is open by the hours until the store sets anything', async () => {
    expect(await status()).toMatchObject({
      zone,
      state: { status: 'open', openNow: true, changesAt: at(0, '17:00') },
      shortStatus: null,
      closedDays: null,
      latestShortEnd: at(1, '09:00'),
      limits,
    });
  });

  it('says whether the Market shows it, and the open time that any pause can end in', async () => {
    const [first, ...rest] = (await status()).openTimes;
    expect(await status()).toMatchObject({ enabled: true });
    expect(first).toEqual({ start: at(0, '09:00'), end: at(0, '17:00') });
    // Up to the stretch that is open after the latest end of a pause, and a pause changes nothing.
    expect(rest).toEqual([{ start: at(1, '09:00'), end: at(1, '17:00') }]);
    await pause(30);
    expect((await status()).openTimes).toEqual([first, ...rest]);
  });

  it('sets nothing while store hours are off in the Market, and can still end what was set', async () => {
    const off = { ok: false, error: { code: 'store-hours.switched-off' } };
    await pause(30);
    await close(3, 4);
    const before = new Map(rows);
    audits = [];
    enabled = false;
    expect(await pause(60)).toEqual(off);
    expect(await uses.set.execute(mine, { kind: 'busy', minutes: 30, extraMinutes: 15 })).toEqual(
      off,
    );
    expect(await close(5, 6)).toEqual(off);
    expect({ rows, audits }).toEqual({ rows: before, audits: [] });
    const { shortStatus } = await status();
    expect(await uses.end.execute(mine, { id: shortStatus!.id })).toMatchObject({
      ok: true,
      value: { shortStatus: null },
    });
  });

  it('gives the first open time after a closing', async () => {
    await close(0, 2);
    expect((await status()).openTimes[0]).toEqual({ start: at(3, '09:00'), end: at(3, '17:00') });
  });

  it('pauses for minutes and opens again by itself', async () => {
    expect(await pause(30)).toMatchObject({
      ok: true,
      value: { state: { status: 'paused', openNow: false, changesAt: at(0, '10:30') } },
    });
    expect(audits).toMatchObject([
      {
        action: 'sellers.store-status.set',
        targetId: me,
        before: { replacedId: null },
        after: { kind: 'paused', reason: 'short-staffed', until: at(0, '10:30') },
      },
    ]);
    clock.advance(Temporal.Duration.from({ minutes: 30 }));
    expect(await status()).toMatchObject({
      state: { status: 'open', openNow: true },
      shortStatus: null,
    });
  });

  it('pauses until the store opens on a later date, over a closed special day', async () => {
    const specialDays = [{ date: day(1), periods: [], label: null }];
    await uses.hours.execute(mine, { expectedVersion: 0, week: null, specialDays });
    const latest = [at(2, '09:00'), clock.now().add({ minutes: limits.pauseMaxMinutes })].sort(
      (a, b) => Temporal.Instant.compare(a, b),
    )[0];
    expect(await pause(null)).toMatchObject({ value: { shortStatus: { until: latest } } });
  });

  it('puts busy in the place of a pause, never both, and keeps the hours version', async () => {
    const paused = await pause(30);
    const extraMinutes = limits.busyStepsMinutes[0]!;
    const busy = await uses.set.execute(mine, { kind: 'busy', minutes: 60, extraMinutes });
    expect(busy).toMatchObject({
      value: { state: { status: 'busy', openNow: true }, shortStatus: { extraMinutes } },
    });
    const replacedId = paused.ok ? paused.value.shortStatus!.id : '';
    expect(audits[1]).toMatchObject({ before: { replacedId }, after: { kind: 'busy' } });
    expect(rows.get(me)).toMatchObject({ version: 2, hoursVersion: 0 });
  });

  it.each([
    [{ kind: 'busy', minutes: 30, extraMinutes: 7 }, 'extraMinutes', 'not-allowed'],
    [{ kind: 'paused', minutes: 30, reason: 'holiday' }, 'reason', 'not-allowed'],
    [{ kind: 'paused', minutes: 1440, reason: 'other' }, 'minutes', 'past-next-opening'],
  ] as const)('refuses %j', async (input, path, problem) => {
    expect(await uses.set.execute(mine, input)).toEqual(
      err({ code: 'validation.failed', fields: [{ path, code: problem }] }),
    );
    expect(rows.size).toBe(0);
    expect(audits).toEqual([]);
  });

  it('ends the pause it names, once', async () => {
    const paused = await pause(30);
    const id = paused.ok ? paused.value.shortStatus!.id : '';
    expect(await uses.end.execute(mine, { id })).toMatchObject({
      value: { state: { status: 'open', openNow: true }, shortStatus: null },
    });
    expect(audits[1]).toMatchObject({
      action: 'sellers.store-status.ended',
      before: { periodId: id, kind: 'paused' },
    });
    expect(await uses.end.execute(mine, { id })).toEqual(err({ code: 'conflict.stale' }));
    expect(audits).toHaveLength(2);
  });

  it('does not end the pause of another member that took its place', async () => {
    const first = await pause(30);
    await pause(60);
    const id = first.ok ? first.value.shortStatus!.id : '';
    expect(await uses.end.execute(mine, { id })).toEqual(err({ code: 'conflict.stale' }));
    expect((await status()).state.status).toBe('paused');
  });

  it('closes from today at once, ends the pause, and lets nobody pause or be busy', async () => {
    await pause(30);
    orders = [ORDER];
    expect(await close(0, 2, 'Back on Friday')).toMatchObject({
      ok: true,
      value: {
        state: { status: 'closed', openNow: false },
        shortStatus: null,
        closedDays: { message: 'Back on Friday', startsAt: clock.now() },
      },
    });
    expect(spans[0]).toEqual({ from: clock.now(), to: at(3, '00:00') });
    const number = (ahead: number) => Number(day(ahead).replaceAll('-', ''));
    expect(audits[1]).toMatchObject({
      after: {
        kind: 'closed',
        firstDate: number(0),
        lastDate: number(2),
        hasMessage: true,
        confirmedOrders: 1,
      },
    });
    expect(JSON.stringify(audits)).not.toContain('Friday');
    expect(await pause(30)).toEqual(err({ code: 'store-status.closed-now' }));
  });

  it('plans a closing, keeps the store open until then, and replaces the plan', async () => {
    await close(3, 4);
    expect(await status()).toMatchObject({
      state: { status: 'open', openNow: true },
      closedDays: { startsAt: null },
    });
    expect(spans[0]).toEqual({ from: at(3, '00:00'), to: at(5, '00:00') });
    expect(await close(5, 5)).toMatchObject({ ok: true });
    expect(rows.get(me)!.closedDays!.firstDate.toString()).toBe(day(5));
  });

  it('shows the list again when the orders or the closing changed since the preview', async () => {
    const dates = { firstDate: day(3), lastDate: day(4) };
    const preview = await uses.preview.execute(mine, dates);
    const confirmation = preview.ok ? preview.value.confirmation : '';
    const save = () => uses.close.execute(mine, { ...dates, message: null, confirmation });
    const changed = err({ code: 'store-status.orders-changed' });
    orders = [ORDER];
    expect(await save()).toEqual(changed);
    orders = [];
    await close(6, 6);
    expect(await save()).toEqual(changed);
    // A changed state of a listed order is the same list.
    orders = [ORDER];
    const again = await uses.preview.execute(mine, dates);
    orders = [{ ...ORDER, ready: true }];
    const confirmed = again.ok ? again.value.confirmation : '';
    expect(
      await uses.close.execute(mine, { ...dates, message: null, confirmation: confirmed }),
    ).toMatchObject({ ok: true });
  });

  it('refuses a closing over the limit, a claim in the message, and unread orders', async () => {
    const max = limits.closedDaysMax;
    expect(await close(0, max)).toMatchObject({
      error: { fields: [{ path: 'lastDate', code: 'closed-too-long' }] },
    });
    expect(await close(0, 1, 'halal certified')).toMatchObject({
      error: { fields: [{ path: 'message', code: 'claim-term' }] },
    });
    orders = null;
    expect(await close(0, 1)).toEqual(err({ code: 'sellers.unavailable' }));
    expect(rows.size).toBe(0);
  });

  it('limits how often an account previews a closing, since each preview reads orders', async () => {
    const dates = { firstDate: day(3), lastDate: day(4) };
    for (let i = 0; i < 60; i += 1) await uses.preview.execute(mine, dates);
    expect(await uses.preview.execute(mine, dates)).toMatchObject({
      error: { code: 'request.throttled' },
    });
    expect(spans).toHaveLength(60);
  });

  it('counts a longer closing from its first day', async () => {
    const max = limits.closedDaysMax;
    await close(0, 2);
    clock.advance(Temporal.Duration.from({ hours: 24 }));
    expect(await close(1, max)).toMatchObject({
      error: { fields: [{ code: 'closed-too-long' }] },
    });
    expect(await close(1, max - 1)).toMatchObject({
      value: { closedDays: { firstDate: today, startsAt: at(0, '10:00') } },
    });
  });

  it('counts the closing when the hours are saved with closed special days beside it', async () => {
    await close(1, limits.closedDaysMax);
    const specialDays = [{ date: day(limits.closedDaysMax + 1), periods: [], label: null }];
    expect(
      await uses.hours.execute(mine, { expectedVersion: 0, week: null, specialDays }),
    ).toMatchObject({ error: { fields: [{ path: 'specialDays', code: 'closed-too-long' }] } });
  });

  it('gives other modules the status without the pause reason or a row id', async () => {
    await pause(30, 'equipment');
    await close(3, 4, 'See you soon');
    const answer = await uses.schedules.execute(mine, { sellerIds: [me] });
    const found = answer.ok ? answer.value.get(me) : undefined;
    expect(found).toEqual({
      kind: 'schedule',
      schedule: {
        zone,
        weekOf: 'market',
        week: WEEK,
        specialDays: [],
        shortStatus: { kind: 'paused', startsAt: at(0, '10:00'), until: at(0, '10:30') },
        closedDays: {
          firstDate: today.add({ days: 3 }),
          lastDate: today.add({ days: 4 }),
          startsAt: null,
          message: 'See you soon',
        },
        version: 2,
      },
    });
  });

  describe('for an admin (seller panel upgrade PR 1.7)', () => {
    const admin = () =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'admin',
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId: null,
        }),
      );
    const view = async () => {
      const read = await uses.admin.execute(admin(), { sellerId: me });
      if (!read.ok) throw new Error(read.error.code);
      return read.value;
    };

    it('shows the hours, the status with its reason and the pauses of the last 30 days', async () => {
      expect(await view()).toMatchObject({
        enabled: true,
        zone,
        week: null,
        marketWeek: WEEK,
        state: { status: 'open', openNow: true },
        shortStatus: null,
        closedDays: null,
        pauses: { count: 0, minutes: 0, more: false },
      });
      await pause(60, 'equipment');
      pauses = [
        { startsAt: at(0, '10:00'), until: at(0, '11:00'), endedAt: null, reason: 'equipment' },
        { startsAt: at(-1, '16:00'), until: at(0, '09:00'), endedAt: null, reason: 'other' },
      ];
      clock.advance(Temporal.Duration.from({ minutes: 20 }));
      expect(await view()).toMatchObject({
        state: { status: 'paused', openNow: false },
        shortStatus: { kind: 'paused', until: at(0, '11:00'), reason: 'equipment' },
        pauses: {
          count: 2,
          minutes: 17 * 60 + 20,
          openMinutes: 80,
          reasons: [
            { reason: 'other', count: 1, minutes: 17 * 60 },
            { reason: 'equipment', count: 1, minutes: 20 },
          ],
        },
      });
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      expect((await view()).shortStatus).toBeNull();
    });

    it('shows only the special days from today on, and a planned closing', async () => {
      rows.set(me, {
        version: 1,
        hoursVersion: 1,
        week: null,
        specialDays: [-1, 0, 3].map((ahead) => ({
          date: today.add({ days: ahead }),
          periods: [],
          label: null,
        })),
        shortStatus: null,
        closedDays: null,
      });
      await close(1, 2, 'Back soon');
      const { specialDays, closedDays } = await view();
      expect(specialDays.map(({ date }) => date.toString())).toEqual([day(0), day(3)]);
      expect(closedDays).toMatchObject({ message: 'Back soon' });
      expect(closedDays!.lastDate.toString()).toBe(day(2));
    });

    it('says when there were more pauses than it adds up', async () => {
      const start = at(-1, '10:00');
      pauses = Array.from({ length: 1001 }, () => ({
        startsAt: start,
        until: start.add({ minutes: 1 }),
        endedAt: null,
        reason: 'other' as const,
      }));
      expect((await view()).pauses).toMatchObject({ count: 1000, more: true });
    });

    it('finds nothing for a store that is not approved, unknown or no id, and refuses a seller', async () => {
      approved = false;
      for (const sellerId of [me, 'nope', undefined]) {
        expect(await uses.admin.execute(admin(), { sellerId })).toEqual({
          ok: false,
          error: { code: 'file.not-found' },
        });
      }
      expect(await uses.admin.execute(mine, { sellerId: me })).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
    });
  });
});
