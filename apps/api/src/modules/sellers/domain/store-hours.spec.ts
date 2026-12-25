import { Temporal } from '@mondapac/shared-kernel';
import {
  longestChosenClosing,
  openMinutesAlwaysReachable,
  parseStoreHours,
  specialDayOverlaps,
  type StoreHoursLimits,
} from './store-hours';
import {
  STORE_SCHEDULE_WALK_DAYS,
  type SpecialDay,
  type StoreSchedule,
  type WeeklyPeriod,
} from './store-schedule';

const TODAY = Temporal.PlainDate.from('2027-01-04'); // a Monday
const LIMITS: StoreHoursLimits = {
  periodsPerDayMax: 2,
  specialDaysMax: 3,
  daysAheadMax: 400,
  pauseMaxMinutes: 4320,
  busyStepsMinutes: [15, 30, 45],
  closedDaysMax: 30,
};

const period = (startDay: number, startMinute: number, lengthMinutes: number): WeeklyPeriod => ({
  startDay,
  startMinute,
  lengthMinutes,
});
const NINE_TO_FIVE = [1, 2, 3, 4, 5].map((day) => period(day, 540, 480));
const day = (date: string, periods: SpecialDay['periods'] = []): SpecialDay => ({
  date: Temporal.PlainDate.from(date),
  periods,
  label: null,
});

const problemsOf = (week: unknown, specialDays: unknown = []) => {
  const parsed = parseStoreHours({ week, specialDays }, LIMITS, TODAY);
  return parsed.ok ? [] : parsed.error;
};

describe('the weekly hours a store may save', () => {
  it('sorts them and takes null as "follow the Market"', () => {
    const parsed = parseStoreHours(
      { week: [period(2, 600, 60), period(1, 600, 60)], specialDays: [] },
      LIMITS,
      TODAY,
    );
    expect(parsed).toMatchObject({ ok: true, value: { week: [{ startDay: 1 }, { startDay: 2 }] } });
    expect(problemsOf(null)).toEqual([]);
  });

  it('never saves a week without an open day', () => {
    expect(problemsOf([])).toEqual([{ path: 'week', code: 'no-open-day' }]);
  });

  it.each([
    ['a day outside 1 to 7', period(8, 0, 60), 'week.0.startDay', 'range'],
    ['a start at 24:00', period(1, 1440, 60), 'week.0.startMinute', 'range'],
    ['no length', period(1, 0, 0), 'week.0.lengthMinutes', 'range'],
    ['more than a day', period(1, 0, 1441), 'week.0.lengthMinutes', 'range'],
    ['half a minute', period(1, 0.5, 60), 'week.0.startMinute', 'range'],
    ['an unknown field', { ...period(1, 0, 60), closed: true }, 'week.0', 'type'],
  ])('refuses %s', (_name, entry, path, code) => {
    expect(problemsOf([entry])).toEqual([{ path, code }]);
  });

  it('refuses an overlap, also past midnight and from Sunday into Monday; touching is fine', () => {
    expect(problemsOf([period(1, 540, 120), period(1, 600, 60)])).toEqual([
      { path: 'week.1', code: 'overlap' },
    ]);
    expect(problemsOf([period(1, 1320, 180), period(2, 0, 120)])).toHaveLength(1);
    expect(problemsOf([period(7, 1320, 180), period(1, 0, 120)])).toHaveLength(1);
    expect(problemsOf([period(7, 1320, 120), period(1, 0, 120)])).toEqual([]);
    expect(problemsOf([1, 2, 3, 4, 5, 6, 7].map((d) => period(d, 0, 1440)))).toEqual([]);
  });

  it('refuses more periods in a day than the Market allows', () => {
    expect(problemsOf([period(1, 0, 10), period(1, 60, 10), period(1, 120, 10)])).toEqual([
      { path: 'week', code: 'too-many' },
    ]);
  });
});

describe('the special days a store may save', () => {
  const sent = (date: unknown, over: object = {}) => ({ date, periods: [], label: null, ...over });

  it('takes a closed day and one with hours, with a label on one line', () => {
    const parsed = parseStoreHours(
      {
        week: null,
        specialDays: [
          sent('2027-03-20', {
            label: '  Eid al-Fitr ',
            periods: [{ startMinute: 600, lengthMinutes: 60 }],
          }),
          sent('2027-01-04'),
        ],
      },
      LIMITS,
      TODAY,
    );
    expect(parsed.ok && parsed.value.specialDays.map((d) => [d.date.toString(), d.label])).toEqual([
      ['2027-01-04', null],
      ['2027-03-20', 'Eid al-Fitr'],
    ]);
  });

  it.each([
    ['a past date', sent('2027-01-03'), 'date', 'past'],
    ['a date too far ahead', sent('2028-02-09'), 'date', 'too-far'],
    ['a date that does not exist', sent('2027-02-30'), 'date', 'format'],
    ['a date with a time', sent('2027-02-20T10:00'), 'date', 'format'],
    ['a number', sent(20270220), 'date', 'format'],
    ['a link in the label', sent('2027-02-20', { label: 'see www.example.com' }), 'label', 'url'],
    ['a long label', sent('2027-02-20', { label: 'a'.repeat(61) }), 'label', 'length'],
  ])('refuses %s', (_name, entry, field, code) => {
    expect(problemsOf(null, [entry])).toEqual([{ path: `specialDays.0.${field}`, code }]);
  });

  it('refuses the same date twice, an overlap inside a day and too many days', () => {
    expect(problemsOf(null, [sent('2027-02-20'), sent('2027-02-20')])).toEqual([
      { path: 'specialDays.1.date', code: 'duplicate' },
    ]);
    const twice = [
      { startMinute: 600, lengthMinutes: 60 },
      { startMinute: 630, lengthMinutes: 60 },
    ];
    expect(problemsOf(null, [sent('2027-02-20', { periods: twice })])).toEqual([
      { path: 'specialDays.0.periods', code: 'overlap' },
    ]);
    const four = ['2027-02-01', '2027-02-02', '2027-02-03', '2027-02-04'].map((d) => sent(d));
    expect(problemsOf(null, four)).toEqual([{ path: 'specialDays', code: 'too-many' }]);
  });

  it('names the special day whose hours meet the day before or after', () => {
    const week = [1, 2, 3, 4, 5, 6, 7].map((d) => period(d, 1080, 480)); // 18:00 to 02:00
    const early = day('2027-01-06', [{ startMinute: 60, lengthMinutes: 60 }]);
    expect(specialDayOverlaps({ week, specialDays: [early] }, [early])).toEqual([
      { path: 'specialDays.0', code: 'overlap-day-before' },
    ]);
    const long = day('2027-01-06', [{ startMinute: 1200, lengthMinutes: 1440 }]);
    expect(specialDayOverlaps({ week, specialDays: [long] }, [long])).toEqual([
      { path: 'specialDays.0', code: 'overlap-day-after' },
    ]);
    // The day before is closed: its evening is gone, so the early hours are free.
    const closedBefore = day('2027-01-05');
    expect(
      specialDayOverlaps({ week, specialDays: [closedBefore, early] }, [closedBefore, early]),
    ).toEqual([]);
  });
});

describe('the longest closing a store chose', () => {
  const longest = (
    specialDays: readonly SpecialDay[],
    closedDays: StoreSchedule['closedDays'] = null,
  ) => longestChosenClosing({ week: NINE_TO_FIVE, specialDays, closedDays });

  it('is zero without any, and does not count weekly days off', () => {
    expect(longest([])).toBe(0);
    expect(longest([day('2027-01-08')])).toBe(1); // a Friday: the weekend is not chosen
  });

  it('joins closed days over the weekly days off between them, not over an open day', () => {
    expect(longest([day('2027-01-08'), day('2027-01-11')])).toBe(4); // Friday and Monday
    expect(longest([day('2027-01-05'), day('2027-01-07')])).toBe(1);
  });

  it('counts closed dates together with the closed special days around them', () => {
    const closed = {
      firstDate: Temporal.PlainDate.from('2027-01-11'),
      lastDate: Temporal.PlainDate.from('2027-01-13'),
      startsAt: null,
      message: null,
    };
    expect(longest([day('2027-01-08'), day('2027-01-14')], closed)).toBe(7);
  });
});

describe('whether the acceptance minutes are always reachable', () => {
  const store = (over: Partial<StoreSchedule>): StoreSchedule => ({
    zone: 'Australia/Sydney',
    weekOf: 'store',
    week: NINE_TO_FIVE,
    specialDays: [],
    closedDays: null,
    shortStatus: null,
    version: 1,
    ...over,
  });

  it('is so for ordinary hours and not for one minute a week', () => {
    expect(openMinutesAlwaysReachable(store({}), TODAY, 480)).toBe(true);
    expect(openMinutesAlwaysReachable(store({ week: [period(1, 0, 1)] }), TODAY, 480)).toBe(false);
  });

  it('sees a stretch far ahead that special days leave too short', () => {
    const week = [period(1, 540, 60)]; // one hour, Mondays: eight or nine in a walk
    const closedMondays = ['2027-06-07', '2027-06-14', '2027-06-21'].map((d) => day(d));
    expect(openMinutesAlwaysReachable(store({ week }), TODAY, 480)).toBe(true);
    expect(
      openMinutesAlwaysReachable(store({ week, specialDays: closedMondays }), TODAY, 480),
    ).toBe(false);
  });

  it('does work in step with the days it walks, at the limits of a Market', () => {
    const week = [1, 2, 3, 4, 5, 6, 7].flatMap((d) =>
      [0, 360, 720, 1080].map((start) => period(d, start, 180)),
    );
    const specialDays = Array.from({ length: 60 }, (_, i) =>
      day(TODAY.add({ days: 340 + i }).toString(), []),
    );
    // Counted, not timed: a clock would measure the machine. It runs inside a save, so each period
    // is placed on the time line once (its start and its end) and no date searches all special days.
    const conversions = jest.spyOn(Temporal.PlainDateTime.prototype, 'toZonedDateTime');
    const searches = jest.spyOn(Temporal.PlainDate.prototype, 'equals');
    try {
      expect(openMinutesAlwaysReachable(store({ week, specialDays }), TODAY, 480)).toBe(false);
      const walked = 340 + specialDays.length + 7 + STORE_SCHEDULE_WALK_DAYS;
      expect(conversions.mock.calls.length).toBeLessThanOrEqual(walked * 4 * 2);
      expect(searches.mock.calls.length).toBeLessThanOrEqual(specialDays.length);
    } finally {
      conversions.mockRestore();
      searches.mockRestore();
    }
  });
});
