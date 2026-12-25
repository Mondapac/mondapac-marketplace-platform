import { err, ok, Temporal, type Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { StoreSchedule, StoreScheduleAnswer } from '../../sellers';
import { FacadeStoreSchedules, storeHoursOf } from './facade-store-schedules';

const A = 'seller-a' as Id<'Seller'>;
const B = 'seller-b' as Id<'Seller'>;
const T = Temporal.Instant.from('2026-10-14T00:00:00Z');

const schedule = (over: Partial<StoreSchedule> = {}): StoreSchedule => ({
  zone: 'UTC',
  weekOf: 'store',
  week: [1, 2, 3, 4, 5, 6, 7].map((startDay) => ({
    startDay,
    startMinute: 540,
    lengthMinutes: 480,
  })),
  specialDays: [],
  closedDays: null,
  shortStatus: null,
  version: 1,
  ...over,
});

describe.each(['AU', 'ZZ'] as const)('the schedules of a cart, through sellers (%s)', (code) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'system', 'hours-0001-abcd');
  const reading = (entries: [Id<'Seller'>, StoreScheduleAnswer][]) => {
    const asked: unknown[] = [];
    return {
      asked,
      port: new FacadeStoreSchedules({
        storeSchedulesOf: (c, sellerIds) => {
          asked.push([c, sellerIds]);
          return Promise.resolve(ok(new Map(entries)));
        },
      }),
    };
  };

  it("asks once for all the sellers, with the caller's context", async () => {
    const { port, asked } = reading([
      [A, { kind: 'schedule', schedule: schedule() }],
      [B, { kind: 'no-approved-seller' }],
    ]);
    const hours = await port.hoursOf(context, [A, B]);
    expect(asked).toEqual([[context, [A, B]]]);
    expect(hours?.get(A)).toMatchObject({ zone: 'UTC', weekOf: 'store' });
    expect(hours?.get(B)).toBe('no-approved-seller');
  });

  it('answers nothing at all when one schedule is unreadable or missing', async () => {
    const good: [Id<'Seller'>, StoreScheduleAnswer] = [
      A,
      { kind: 'schedule', schedule: schedule() },
    ];
    const unreadable = reading([good, [B, { kind: 'unreadable' }]]);
    expect(await unreadable.port.hoursOf(context, [A, B])).toBeNull();
    expect(await reading([good]).port.hoursOf(context, [A, B])).toBeNull();
  });

  it('answers nothing when the read fails or throws', async () => {
    const failing = new FacadeStoreSchedules({
      storeSchedulesOf: () => Promise.resolve(err({ code: 'sellers.unavailable' }) as never),
    });
    expect(await failing.hoursOf(context, [A])).toBeNull();
    const throwing = new FacadeStoreSchedules({
      storeSchedulesOf: () => Promise.reject(new Error('down')),
    });
    expect(await throwing.hoursOf(context, [A])).toBeNull();
  });
});

describe("a schedule as ordering's hours", () => {
  it('answers with the functions of the sellers contract', () => {
    const hours = storeHoursOf(schedule());
    const nine = T.add({ hours: 9 });
    expect(hours.isOpenAt(T)).toBe(false);
    expect(hours.nextOpeningAt(T)).toEqual(nine);
    expect(hours.addOpenMinutes(T, 60)).toEqual(T.add({ hours: 10 }));
    expect(hours.deliverySpans(T, T.add({ hours: 24 }))).toEqual([
      { start: nine, end: T.add({ hours: 17 }) },
    ]);
    const until = T.add({ hours: 2 });
    expect(hours.isWeekKeptBetween(T, until)).toBe(true);
    const paused = storeHoursOf(schedule({ shortStatus: { kind: 'paused', startsAt: T, until } }));
    expect(paused.isWeekKeptBetween(T, until)).toBe(false);
  });

  it('adds minutes only while busy, from its start up to its end', () => {
    const until = T.add({ hours: 2 });
    const busy = storeHoursOf(
      schedule({ shortStatus: { kind: 'busy', startsAt: T, until, extraMinutes: 30 } }),
    );
    expect(busy.extraMinutesAt(T.subtract({ milliseconds: 1 }))).toBe(0);
    expect(busy.extraMinutesAt(T)).toBe(30);
    expect(busy.extraMinutesAt(until)).toBe(0);
    const paused = storeHoursOf(schedule({ shortStatus: { kind: 'paused', startsAt: T, until } }));
    expect(paused.extraMinutesAt(T)).toBe(0);
    expect(storeHoursOf(schedule()).extraMinutesAt(T)).toBe(0);
  });
});
