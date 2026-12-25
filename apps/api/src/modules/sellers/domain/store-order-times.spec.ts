import { Temporal } from '@mondapac/shared-kernel';
import { deliverySpans, isWeekKeptBetween, nextWorkingDayEnd } from './store-order-times';
import type { SpecialDay, StoreSchedule, WeeklyPeriod } from './store-schedule';

// Both test Markets' zones, and Sydney for the clock change.
const BRISBANE = 'Australia/Brisbane';
const KUALA_LUMPUR = 'Asia/Kuala_Lumpur';
const SYDNEY = 'Australia/Sydney';

const every = (startMinute: number, lengthMinutes: number, days = [1, 2, 3, 4, 5, 6, 7]) =>
  days.map((startDay): WeeklyPeriod => ({ startDay, startMinute, lengthMinutes }));

describe.each([BRISBANE, KUALA_LUMPUR])('the time a scheduled window may use (%s)', (zone) => {
  const at = (local: string) =>
    Temporal.PlainDateTime.from(local).toZonedDateTime(zone).toInstant();
  const date = (text: string) => Temporal.PlainDate.from(text);
  const special = (day: string, periods: SpecialDay['periods'] = []): SpecialDay => ({
    date: date(day),
    periods,
    label: null,
  });
  const schedule = (over: Partial<StoreSchedule> = {}): StoreSchedule => ({
    zone,
    weekOf: 'store',
    week: every(9 * 60, 8 * 60, [1, 2, 3, 4, 5]), // Monday to Friday, 9:00 to 17:00
    specialDays: [],
    closedDays: null,
    shortStatus: null,
    version: 1,
    ...over,
  });
  /** `MM-DDTHH:MM/MM-DDTHH:MM` in the store's zone. 4 January 2027 is a Monday. */
  const spans = (store: StoreSchedule, from: string, to: string) =>
    deliverySpans(store, at(from), at(to)).map(({ start, end }) =>
      [start, end]
        .map((one) =>
          one
            .toZonedDateTimeISO(zone)
            .toPlainDateTime()
            .toString({ smallestUnit: 'minute' })
            .slice(5),
        )
        .join('/'),
    );

  describe('of a store with its own hours', () => {
    it('is its open time, cut to the range', () => {
      expect(spans(schedule(), '2027-01-08T12:00', '2027-01-11T10:00')).toEqual([
        '01-08T12:00/01-08T17:00',
        '01-11T09:00/01-11T10:00',
      ]);
      expect(spans(schedule(), '2027-01-09T00:00', '2027-01-10T23:00')).toEqual([]);
    });

    it('joins days that touch, and keeps the night of the day before the range', () => {
      const allDay = schedule({ week: every(0, 1440) });
      expect(spans(allDay, '2027-01-04T10:00', '2027-01-07T10:00')).toEqual([
        '01-04T10:00/01-07T10:00',
      ]);
      const nights = schedule({ week: every(22 * 60, 6 * 60) });
      expect(spans(nights, '2027-01-04T01:00', '2027-01-04T23:00')).toEqual([
        '01-04T01:00/01-04T04:00',
        '01-04T22:00/01-04T23:00',
      ]);
    });

    it('leaves out a pause, closed days and a special day off', () => {
      const store = schedule({
        shortStatus: {
          kind: 'paused',
          startsAt: at('2027-01-04T10:00'),
          until: at('2027-01-04T12:00'),
        },
        specialDays: [special('2027-01-05', [{ startMinute: 600, lengthMinutes: 60 }])],
        closedDays: {
          firstDate: date('2027-01-06'),
          lastDate: date('2027-01-07'),
          startsAt: null,
          message: null,
        },
      });
      expect(spans(store, '2027-01-04T00:00', '2027-01-09T00:00')).toEqual([
        '01-04T09:00/01-04T10:00',
        '01-04T12:00/01-04T17:00',
        '01-05T10:00/01-05T11:00',
        '01-08T09:00/01-08T17:00',
      ]);
    });
  });

  describe('the end of the next working day', () => {
    const end = (store: StoreSchedule, after: string) =>
      nextWorkingDayEnd(store, at(after))
        ?.toZonedDateTimeISO(zone)
        .toPlainDateTime()
        .toString({ smallestUnit: 'minute' }) ?? null;

    it('is on the first later local date the store opens, whatever the hour of the day', () => {
      expect(end(schedule(), '2027-01-04T00:00')).toBe('2027-01-05T17:00');
      expect(end(schedule(), '2027-01-04T23:59')).toBe('2027-01-05T17:00');
      // Friday: the weekend is no working day.
      expect(end(schedule(), '2027-01-08T10:00')).toBe('2027-01-11T17:00');
    });

    it('is the end of the last period that starts on that day, also after midnight', () => {
      const split = schedule({ week: [...every(540, 180), ...every(1080, 480)] });
      expect(end(split, '2027-01-04T10:00')).toBe('2027-01-06T02:00');
    });

    it('passes closed days and special days off, and keeps special opening times', () => {
      const store = schedule({
        closedDays: {
          firstDate: date('2027-01-05'),
          lastDate: date('2027-01-06'),
          startsAt: at('2027-01-04T12:00'),
          message: null,
        },
        specialDays: [
          special('2027-01-07'),
          special('2027-01-08', [{ startMinute: 600, lengthMinutes: 60 }]),
        ],
      });
      expect(end(store, '2027-01-04T10:00')).toBe('2027-01-08T11:00');
    });

    it('passes a day the store is paused for as a whole', () => {
      const store = schedule({
        shortStatus: {
          kind: 'paused',
          startsAt: at('2027-01-04T16:00'),
          until: at('2027-01-05T18:00'),
        },
      });
      expect(end(store, '2027-01-04T16:30')).toBe('2027-01-06T17:00');
    });

    it('is null when no day opens within the walk', () => {
      expect(end(schedule({ week: [] }), '2027-01-04T10:00')).toBeNull();
    });
  });

  it("is the open time of the Market's week for a store without hours of its own", () => {
    const own = schedule({ specialDays: [special('2027-01-05')] });
    const market = schedule({ ...own, weekOf: 'market' });
    for (const [from, to] of [
      ['2027-01-04T12:00', '2027-01-07T10:00'],
      ['2027-01-09T00:00', '2027-01-10T23:00'],
    ] as const) {
      expect(spans(market, from, to)).toEqual(spans(own, from, to));
    }
    expect(spans(market, '2027-01-04T12:00', '2027-01-07T10:00')).toEqual([
      '01-04T12:00/01-04T17:00',
      '01-06T09:00/01-06T17:00',
      '01-07T09:00/01-07T10:00',
    ]);
  });

  describe('is left as the week has it', () => {
    const kept = (store: StoreSchedule, from: string, to: string) =>
      isWeekKeptBetween(store, at(from), at(to));

    it('without a special day or status, also on a weekend and while busy', () => {
      expect(kept(schedule(), '2027-01-08T12:00', '2027-01-11T10:00')).toBe(true);
      const busy = schedule({
        shortStatus: {
          kind: 'busy',
          startsAt: at('2027-01-08T12:00'),
          until: at('2027-01-08T16:00'),
          extraMinutes: 30,
        },
      });
      expect(kept(busy, '2027-01-08T12:00', '2027-01-11T10:00')).toBe(true);
      expect(kept(schedule(), '2027-01-08T12:00', '2027-01-08T12:00')).toBe(true);
    });

    it('except where a special day closes, not inside its opening times', () => {
      const store = schedule({
        specialDays: [
          special('2027-01-05'),
          special('2027-01-07', [{ startMinute: 600, lengthMinutes: 120 }]),
        ],
      });
      expect(kept(store, '2027-01-04T12:00', '2027-01-05T00:00')).toBe(true);
      expect(kept(store, '2027-01-04T12:00', '2027-01-05T00:01')).toBe(false);
      expect(kept(store, '2027-01-06T00:00', '2027-01-07T00:00')).toBe(true);
      expect(kept(store, '2027-01-07T10:00', '2027-01-07T12:00')).toBe(true);
      expect(kept(store, '2027-01-07T10:00', '2027-01-07T12:01')).toBe(false);
    });

    it('except in a pause, and in a closing from the instant it was made', () => {
      const paused = schedule({
        shortStatus: {
          kind: 'paused',
          startsAt: at('2027-01-04T15:00'),
          until: at('2027-01-04T18:00'),
        },
      });
      expect(kept(paused, '2027-01-04T12:00', '2027-01-04T15:00')).toBe(true);
      expect(kept(paused, '2027-01-04T12:00', '2027-01-04T15:01')).toBe(false);
      expect(kept(paused, '2027-01-04T18:00', '2027-01-05T00:00')).toBe(true);
      const closed = schedule({
        closedDays: {
          firstDate: date('2027-01-04'),
          lastDate: date('2027-01-05'),
          startsAt: at('2027-01-04T15:00'),
          message: null,
        },
      });
      expect(kept(closed, '2027-01-04T12:00', '2027-01-04T15:00')).toBe(true);
      expect(kept(closed, '2027-01-04T12:00', '2027-01-06T00:00')).toBe(false);
      expect(kept(closed, '2027-01-06T00:00', '2027-01-07T00:00')).toBe(true);
    });
  });

  it('is nothing for an empty or backward range', () => {
    expect(spans(schedule(), '2027-01-04T10:00', '2027-01-04T10:00')).toEqual([]);
    expect(spans(schedule(), '2027-01-04T11:00', '2027-01-04T10:00')).toEqual([]);
  });
});

it('follows the wall clock over a clock change (Sydney)', () => {
  // 4 October 2026: 02:00 becomes 03:00, so 09:00 is 22:00 UTC and no longer 23:00.
  const store: StoreSchedule = {
    zone: SYDNEY,
    weekOf: 'store',
    week: every(9 * 60, 60),
    specialDays: [],
    closedDays: null,
    shortStatus: null,
    version: 1,
  };
  const found = deliverySpans(
    store,
    Temporal.Instant.from('2026-10-02T12:00:00Z'),
    Temporal.Instant.from('2026-10-04T12:00:00Z'),
  );
  expect(found.map(({ start }) => start.toString())).toEqual([
    '2026-10-02T23:00:00Z',
    '2026-10-03T22:00:00Z',
  ]);
});
