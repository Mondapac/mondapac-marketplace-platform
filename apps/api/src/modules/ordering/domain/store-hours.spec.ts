import { Temporal } from '@mondapac/shared-kernel';
import { TEST_ACCEPTANCE_RULES } from '../../../../test/support/ordering-policy';
import {
  collectFromBy,
  earliestWindowStartBy,
  fastMethodsOpenBy,
  graceEndBy,
  pickupOpenBy,
  prepMinutesBy,
  readyDeadlineBy,
  storeHoursRefusalOf,
  type StoreHours,
  type TimeSpan,
} from './store-hours';

// Ordering's own rules on a hand-made store: open in the given spans, nothing else known. That
// real schedules answer these questions right is tested with sellers and with the adapter.

const T = Temporal.Instant.from('2026-10-14T00:00:00Z');
const h = (hours: number) => T.add({ minutes: Math.round(hours * 60) });
const compare = (a: Temporal.Instant, b: Temporal.Instant) => Temporal.Instant.compare(a, b);

const MANUAL = { ...TEST_ACCEPTANCE_RULES, enabled: true, storeHoursEnabled: true };
const AUTOMATIC = { ...MANUAL, enabled: false };

/** A store open in `open` (hours from T); `kept` is the time no own special day or status closes. */
const store = (
  open: readonly (readonly [number, number])[],
  over: {
    weekOf?: 'store' | 'market';
    kept?: readonly (readonly [number, number])[];
    extra?: number;
  } = {},
): StoreHours => {
  const spansOf = (list: readonly (readonly [number, number])[]): TimeSpan[] =>
    list.map(([start, end]) => ({ start: h(start), end: h(end) }));
  const spans = spansOf(open);
  const next = (at: Temporal.Instant) => {
    const span = spans.find(({ end }) => compare(end, at) > 0);
    return span === undefined ? null : compare(span.start, at) > 0 ? span.start : at;
  };
  return {
    zone: 'UTC',
    weekOf: over.weekOf ?? 'store',
    isOpenAt: (at) => next(at)?.equals(at) ?? false,
    nextOpeningAt: next,
    addOpenMinutes: (from, minutes) => {
      let left = minutes * 60_000;
      for (const span of spans) {
        const begin = compare(span.start, from) > 0 ? span.start : from;
        const available = span.end.epochMilliseconds - begin.epochMilliseconds;
        if (available <= 0) continue;
        if (left <= available) return begin.add({ milliseconds: left });
        left -= available;
      }
      return null;
    },
    deliverySpans: (from, to) =>
      spansOf(open)
        .map(({ start, end }) => ({
          start: compare(start, from) > 0 ? start : from,
          end: compare(end, to) < 0 ? end : to,
        }))
        .filter(({ start, end }) => compare(start, end) < 0),
    isWeekKeptBetween: (from, to) =>
      spansOf(over.kept ?? always).some(
        ({ start, end }) => compare(start, from) <= 0 && compare(end, to) >= 0,
      ),
    // Every span here is one working day.
    nextWorkingDayEnd: (after) =>
      spans.find(({ start }) => start.toString().slice(0, 10) > after.toString().slice(0, 10))
        ?.end ?? null,
    extraMinutesAt: () => over.extra ?? 0,
  };
};

const day = store([
  [9, 17],
  [33, 41],
]);
const always = [[-1000, 1000]] as const;
const window = (start: number, end: number) => ({
  method: 'scheduled' as const,
  window: { start: h(start), end: h(end) },
});
const only = (method: 'instant' | 'same_day' | 'pickup') => ({ method, window: null });

describe('fast methods', () => {
  it.each([MANUAL, AUTOMATIC])('are open while the store is, not at the closing', (rules) => {
    expect(fastMethodsOpenBy(day, h(8.99))).toBe(false);
    expect(fastMethodsOpenBy(day, h(9))).toBe(true);
    expect(fastMethodsOpenBy(day, h(17))).toBe(false);
    for (const method of ['instant', 'same_day'] as const) {
      expect(storeHoursRefusalOf(rules, day, only(method), h(10), 7)).toBeNull();
      expect(storeHoursRefusalOf(rules, day, only(method), h(17), 7)).toBe('store-closed');
    }
  });

  it("follow the Market's week like a week of the store's own, whatever the acceptance", () => {
    const night = store([[9, 17]], { weekOf: 'market', kept: always });
    expect(fastMethodsOpenBy(night, h(16))).toBe(true);
    expect(fastMethodsOpenBy(night, h(20))).toBe(false);
    expect(storeHoursRefusalOf(AUTOMATIC, night, only('instant'), h(20), 7)).toBe('store-closed');
  });
});

describe('scheduled windows', () => {
  it('start after the whole acceptance time, counted in open minutes', () => {
    expect(earliestWindowStartBy(MANUAL, day, h(16))).toEqual(h(34));
    expect(storeHoursRefusalOf(MANUAL, day, window(33, 35), h(16), 7)).toBe(
      'window-before-acceptance',
    );
    expect(storeHoursRefusalOf(MANUAL, day, window(34, 36), h(16), 7)).toBeNull();
  });

  it('start later by the extra minutes of a busy store', () => {
    const busy = store([[9, 17]], { extra: 30 });
    expect(earliestWindowStartBy(MANUAL, busy, h(9))).toEqual(h(11.5));
    expect(earliestWindowStartBy(AUTOMATIC, busy, h(9))).toEqual(h(9.5));
    expect(earliestWindowStartBy(AUTOMATIC, day, h(9))).toBeNull();
  });

  it('lie whole inside one stretch of time', () => {
    expect(storeHoursRefusalOf(AUTOMATIC, day, window(15, 17), h(10), 7)).toBeNull();
    expect(storeHoursRefusalOf(AUTOMATIC, day, window(16, 18), h(10), 7)).toBe(
      'window-outside-hours',
    );
    expect(storeHoursRefusalOf(AUTOMATIC, day, window(20, 22), h(10), 7)).toBe(
      'window-outside-hours',
    );
    const lunch = store([
      [9, 12],
      [13, 17],
    ]);
    expect(storeHoursRefusalOf(AUTOMATIC, lunch, window(11, 14), h(10), 7)).toBe(
      'window-outside-hours',
    );
  });

  it("lie inside the Market's week for a store without hours of its own", () => {
    const plain = store([[9, 17]], { weekOf: 'market', kept: always });
    expect(storeHoursRefusalOf(AUTOMATIC, plain, window(15, 17), h(10), 7)).toBeNull();
    expect(storeHoursRefusalOf(AUTOMATIC, plain, window(16, 18), h(10), 7)).toBe(
      'window-outside-hours',
    );
  });

  it('are refused when no acceptance deadline can be worked out, or none was given', () => {
    const short = store([[9, 10]]);
    expect(earliestWindowStartBy(MANUAL, short, h(9))).toBeUndefined();
    expect(storeHoursRefusalOf(MANUAL, short, window(20, 22), h(9), 7)).toBe(
      'window-before-acceptance',
    );
    expect(
      storeHoursRefusalOf(AUTOMATIC, day, { method: 'scheduled', window: null }, h(9), 7),
    ).toBe('window-outside-hours');
  });
});

describe('pickup', () => {
  // The next opening is on local day 3.
  const later = store([[3 * 24 + 9, 3 * 24 + 17]]);

  it('is taken while closed when the store opens within the days ahead', () => {
    expect(pickupOpenBy(MANUAL, later, h(23), 3)).toBe(true);
    expect(pickupOpenBy(MANUAL, later, h(23), 2)).toBe(false);
    expect(storeHoursRefusalOf(MANUAL, later, only('pickup'), h(0), 2)).toBe('no-opening-soon');
    expect(storeHoursRefusalOf(MANUAL, later, only('pickup'), h(0), 3)).toBeNull();
  });

  it('is refused without an opening, and under Manual without a deadline', () => {
    expect(pickupOpenBy(AUTOMATIC, store([]), h(0), 7)).toBe(false);
    const short = store([[9, 10]]);
    expect(pickupOpenBy(MANUAL, short, h(9), 7)).toBe(false);
    expect(pickupOpenBy(AUTOMATIC, short, h(9), 7)).toBe(true);
  });
});

describe('the time a pickup can be collected from', () => {
  it('is the preparation time after the opening, moved to an opening when closed by then', () => {
    expect(collectFromBy(day, h(10), 60)).toEqual(h(11));
    expect(collectFromBy(day, h(2), 60)).toEqual(h(10));
    expect(collectFromBy(day, h(16.5), 60)).toEqual(h(33));
    expect(collectFromBy(day, h(10), null)).toEqual(h(10));
    expect(collectFromBy(store([[9, 17]], { extra: 30 }), h(10), 60)).toEqual(h(11.5));
    expect(collectFromBy(day, h(50), 60)).toBeNull();
    expect(collectFromBy(day, h(40.5), 60)).toBeNull();
  });

  it("is told for a store on the Market's week too", () => {
    const plain = store([[9, 17]], { weekOf: 'market', kept: always });
    expect(collectFromBy(plain, h(2), 60)).toEqual(h(10));
    expect(collectFromBy(plain, h(10), 60)).toEqual(h(11));
  });
});

describe('the end of the grace of an automatic cancel', () => {
  it('is the later of the calendar grace and the end of the next working day', () => {
    // Open today and tomorrow, 09:00 to 17:00: 24 hours from 10:00 is still inside tomorrow.
    expect(graceEndBy(day, h(10), 24)).toEqual(h(41));
    expect(graceEndBy(day, h(10), 48)).toEqual(h(58));
    expect(graceEndBy(day, h(10), 0)).toEqual(h(41));
    // Closed until day 3.
    expect(
      graceEndBy(
        store([
          [9, 17],
          [81, 89],
        ]),
        h(10),
        24,
      ),
    ).toEqual(h(89));
  });

  it('is the calendar grace when no working day is found', () => {
    expect(graceEndBy(store([]), h(10), 24)).toEqual(h(34));
  });

  it("stays the calendar grace on the Market's week, unless the store closed in it", () => {
    const hours = [
      [9, 17],
      [57, 65],
    ] as const;
    expect(graceEndBy(store(hours, { weekOf: 'market', kept: always }), h(10), 24)).toEqual(h(34));
    const closed = store(hours, {
      weekOf: 'market',
      kept: [
        [-1000, 24],
        [48, 1000],
      ],
    });
    expect(graceEndBy(closed, h(10), 24)).toEqual(h(65));
    // The closing begins only after the grace has ended.
    expect(graceEndBy(closed, h(0), 23)).toEqual(h(23));
  });

  it('starts from the ready promise', () => {
    const instant = { deliveryMethod: 'instant' as const, deliveryWindow: null };
    const long = store([]);
    expect(readyDeadlineBy(long, { ...instant, readyPrepMinutes: 90 }, h(10), 24)).toEqual(h(35.5));
    expect(readyDeadlineBy(long, { ...instant, readyPrepMinutes: null }, h(10), 24)).toEqual(h(34));
    const scheduled = {
      deliveryMethod: 'scheduled' as const,
      deliveryWindow: { start: h(30) },
      readyPrepMinutes: 90,
    };
    expect(readyDeadlineBy(long, scheduled, h(10), 24)).toEqual(h(54));
  });
});

describe('the frozen preparation minutes', () => {
  const busy = store(always, { extra: 45 });

  it('grow while busy, but not for a scheduled order or where no promise is made', () => {
    expect(prepMinutesBy(busy, 'instant', 60, T)).toBe(105);
    expect(prepMinutesBy(busy, 'same_day', 60, T)).toBe(105);
    expect(prepMinutesBy(busy, 'pickup', 60, T)).toBe(105);
    expect(prepMinutesBy(busy, 'scheduled', 60, T)).toBe(60);
    expect(prepMinutesBy(busy, 'pickup', null, T)).toBeNull();
    expect(prepMinutesBy(day, 'pickup', 60, T)).toBe(60);
  });

  it('stay inside what the column holds', () => {
    expect(prepMinutesBy(busy, 'pickup', 2870, T)).toBe(2880);
  });
});
