import { Temporal } from '@mondapac/shared-kernel';
import type { ClosedDays, StoreSchedule, WeeklyPeriod } from './store-schedule';
import { closingProblems, plannedClosing, shortEndOf } from './store-status';

const ZONE = 'Australia/Brisbane';
const at = (local: string) => Temporal.PlainDateTime.from(local).toZonedDateTime(ZONE).toInstant();
const date = (text: string) => Temporal.PlainDate.from(text);
const NOW = at('2027-01-04T10:00'); // a Monday
const TODAY = date('2027-01-04');
const LIMITS = { pauseMaxMinutes: 4320, closedDaysMax: 30, daysAheadMax: 400 };
const week = [1, 2, 3, 4, 5, 6, 7].map((startDay): WeeklyPeriod => ({
  startDay,
  startMinute: 540,
  lengthMinutes: 480,
}));
const store = (over: Partial<StoreSchedule> = {}): StoreSchedule => ({
  zone: ZONE,
  weekOf: 'store',
  week,
  specialDays: [],
  closedDays: null,
  shortStatus: null,
  version: 1,
  ...over,
});
const closed = (first: string, last: string, startsAt: Temporal.Instant | null = null) =>
  ({ firstDate: date(first), lastDate: date(last), startsAt, message: null }) satisfies ClosedDays;

describe('how long a busy time or a pause lasts', () => {
  const until = (minutes: unknown, schedule = store()) => {
    const end = shortEndOf(minutes, schedule, NOW, LIMITS);
    return end.ok
      ? end.value.toZonedDateTimeISO(ZONE).toPlainDateTime().toString({ smallestUnit: 'minute' })
      : end.error[0]!.code;
  };

  it('takes minutes, or runs until the first opening of a later date', () => {
    expect(until(30)).toBe('2027-01-04T10:30');
    expect(until(null)).toBe('2027-01-05T09:00');
  });

  it('never passes that opening', () => {
    expect(until(23 * 60)).toBe('2027-01-05T09:00');
    expect(until(23 * 60 + 1)).toBe('past-next-opening');
  });

  it("stops at the Market's limit when the store opens later or not at all", () => {
    const mondays = store({ week: week.slice(0, 1) });
    expect(until(null, mondays)).toBe('2027-01-07T10:00');
    expect(until(4321, mondays)).toBe('too-long');
    expect(until(null, store({ week: [] }))).toBe('2027-01-07T10:00');
  });

  it.each([0, -5, 1.5, '30', undefined])('refuses %p minutes', (minutes) => {
    expect(until(minutes)).toBe('range');
  });
});

describe('the dates of a closing', () => {
  const plan = (first: string, last: string, current: ClosedDays | null = null) => {
    const found = plannedClosing(
      { firstDate: date(first), lastDate: date(last) },
      current,
      TODAY,
      NOW,
    );
    return found.ok
      ? [found.value.firstDate.toString(), found.value.lastDate.toString(), found.value.startsAt]
      : found.error;
  };

  it('begins at once today and plans a later date', () => {
    expect(plan('2027-01-04', '2027-01-06')).toEqual(['2027-01-04', '2027-01-06', NOW]);
    expect(plan('2027-01-05', '2027-01-05')).toEqual(['2027-01-05', '2027-01-05', null]);
  });

  it('refuses past dates and a last date before the first', () => {
    expect(plan('2027-01-03', '2027-01-06')).toEqual([{ path: 'firstDate', code: 'past' }]);
    expect(plan('2027-01-02', '2027-01-03')).toEqual([{ path: 'lastDate', code: 'past' }]);
    expect(plan('2027-01-06', '2027-01-05')).toEqual([{ path: 'lastDate', code: 'before-first' }]);
  });

  it('only changes the end of a closing in force, which keeps its beginning', () => {
    const began = at('2027-01-02T15:00');
    const current = closed('2027-01-02', '2027-01-08', began);
    const kept = ['2027-01-02', '2027-01-10', began];
    expect(plan('2027-01-02', '2027-01-10', current)).toEqual(kept);
    expect(plan('2027-01-04', '2027-01-10', current)).toEqual(kept);
    expect(plan('2027-01-06', '2027-01-10', current)).toEqual([
      { path: 'firstDate', code: 'closed-now' },
    ]);
  });

  it('replaces a closing that has not begun', () => {
    const current = closed('2027-02-01', '2027-02-05');
    expect(plan('2027-01-20', '2027-01-21', current)).toEqual(['2027-01-20', '2027-01-21', null]);
  });
});

describe('whether the store may close', () => {
  const codes = (over: Partial<StoreSchedule>, limits = LIMITS) =>
    closingProblems(store(over), TODAY, limits, 480).map(({ code }) => code);

  it('allows the limit and refuses a day more, with closed special days beside it', () => {
    expect(codes({ closedDays: closed('2027-01-04', '2027-02-02') })).toEqual([]);
    expect(codes({ closedDays: closed('2027-01-04', '2027-02-03') })).toEqual(['closed-too-long']);
    const next = [{ date: date('2027-02-03'), periods: [], label: null }];
    expect(codes({ closedDays: closed('2027-01-04', '2027-02-02'), specialDays: next })).toEqual([
      'closed-too-long',
    ]);
  });

  it('refuses a closing too far ahead and one that leaves too little open time', () => {
    expect(codes({ closedDays: closed('2028-02-08', '2028-02-09') })).toEqual(['too-far']);
    // One hour on Mondays: eight weeks of the walk reach eight hours, less the closed ones.
    const hour = [{ startDay: 1, startMinute: 540, lengthMinutes: 60 }];
    expect(codes({ week: hour, closedDays: closed('2027-01-11', '2027-01-12') })).toEqual([
      'too-little-open-time',
    ]);
  });
});
