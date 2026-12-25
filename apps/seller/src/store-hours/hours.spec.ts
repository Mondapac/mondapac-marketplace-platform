import { describe, expect, it } from 'vitest';
import {
  addDays,
  dayProblem,
  daysBetween,
  groupsOf,
  hoursOn,
  neighbourProblem,
  periodOf,
  serverProblems,
  spanOf,
  tidyGroups,
  toBody,
  toDraft,
  weekdayOf,
  weekProblems,
  type DayDraft,
  type SpecialGroup,
} from './hours.ts';
import { storeHoursOf, type StoreHoursView } from './types.ts';

const CLOSED: DayDraft = { open: false, periods: [] };
const day = (...times: [string, string][]): DayDraft => ({
  open: true,
  periods: times.map(([start, end]) => ({ start, end })),
});
const week = (days: Record<number, DayDraft>) =>
  [1, 2, 3, 4, 5, 6, 7].map((one) => days[one] ?? CLOSED);
const group = (over: Partial<SpecialGroup> & { first: string }): SpecialGroup => ({
  last: over.first,
  periods: [],
  label: '',
  ...over,
});
const VIEW: StoreHoursView = {
  enabled: true,
  version: 3,
  zone: 'Pacific/Auckland',
  week: [
    { startDay: 6, startMinute: 960, lengthMinutes: 540 },
    { startDay: 6, startMinute: 540, lengthMinutes: 180 },
  ],
  marketWeek: [{ startDay: 1, startMinute: 540, lengthMinutes: 480 }],
  specialDays: [],
  limits: { periodsPerDayMax: 4, specialDaysMax: 60, daysAheadMax: 400, closedDaysMax: 30 },
  calendar: { holidays: [], occasions: [] },
};

describe('the answer of the API', () => {
  it('is taken only when it is whole', () => {
    expect(storeHoursOf(VIEW)).toEqual(VIEW);
    for (const bad of [
      null,
      { ...VIEW, enabled: 'yes' },
      { ...VIEW, week: [{ startDay: 1 }] },
      { ...VIEW, specialDays: [{ date: 'soon', periods: [], label: null }] },
      { ...VIEW, limits: {} },
      { ...VIEW, calendar: { holidays: [{ date: '2027-01-01' }], occasions: [] } },
    ]) {
      expect(storeHoursOf(bad)).toBeNull();
    }
  });
});

describe('clock times and minutes', () => {
  it.each([
    ['09:00', '17:00', 540, 480, null],
    ['16:00', '01:00', 960, 540, 'next-day'],
    ['18:00', '00:00', 1080, 360, 'midnight'],
    ['00:00', '00:00', 0, 1440, 'whole-day'],
    ['08:00', '08:00', 480, 1440, 'whole-day'],
  ])('%s to %s', (start, end, startMinute, lengthMinutes, span) => {
    expect(periodOf({ start, end })).toEqual({ startMinute, lengthMinutes });
    expect(spanOf({ start, end })).toBe(span);
  });

  it('has no period while a time is missing', () => {
    expect(periodOf({ start: '09:00', end: '' })).toBeNull();
    expect(spanOf({ start: '', end: '09:00' })).toBeNull();
  });

  it('gives back exactly what it read, in order', () => {
    const body = toBody(toDraft(VIEW));
    expect(body.week).toEqual([VIEW.week![1], VIEW.week![0]]);
    expect(toBody(toDraft({ ...VIEW, week: null })).week).toBeNull();
  });
});

describe('dates', () => {
  it('counts over a change of clocks, a month and a leap day', () => {
    expect(addDays('2028-02-28', 2)).toBe('2028-03-01');
    expect(addDays('2027-04-03', 1)).toBe('2027-04-04');
    expect(daysBetween('2027-02-08', '2027-03-09')).toBe(30);
    expect(weekdayOf('2027-01-03')).toBe(7);
    expect(weekdayOf('2027-01-04')).toBe(1);
  });
});

describe('special days in a row', () => {
  const evening = [{ startMinute: 900, lengthMinutes: 600 }];
  it('are one row while hours and name are the same', () => {
    const groups = groupsOf([
      { date: '2027-02-10', periods: [], label: null },
      { date: '2027-02-09', periods: evening, label: 'Ramadan' },
      { date: '2027-02-08', periods: evening, label: 'Ramadan' },
      { date: '2027-02-12', periods: [], label: null },
    ]);
    expect(groups.map(({ first, last }) => [first, last])).toEqual([
      ['2027-02-08', '2027-02-09'],
      ['2027-02-10', '2027-02-10'],
      ['2027-02-12', '2027-02-12'],
    ]);
    expect(tidyGroups(groups)).toEqual(groups);
  });

  it('come back day by day, an empty name as none', () => {
    const special = [group({ first: '2027-02-08', last: '2027-02-09', label: ' ' })];
    expect(toBody({ own: false, week: week({}), special }).specialDays).toEqual([
      { date: '2027-02-08', periods: [], label: null },
      { date: '2027-02-09', periods: [], label: null },
    ]);
  });
});

describe('hours that cannot be saved', () => {
  it('finds a missing time and hours of one day that run into each other', () => {
    expect(dayProblem([{ start: '09:00', end: '' }])).toEqual({ code: 'incomplete' });
    const twice = [
      { start: '14:00', end: '18:00' },
      { start: '09:00', end: '14:30' },
    ];
    expect(dayProblem(twice)).toEqual({ code: 'overlap-same-day' });
    expect(dayProblem([{ start: '09:00', end: '14:00' }, twice[0]!])).toBeNull();
  });

  it('finds a night that runs into the next morning, from Sunday into Monday too', () => {
    const late = week({
      6: day(['16:00', '01:00']),
      7: day(['00:30', '12:00'], ['20:00', '02:00']),
    });
    expect([...weekProblems(late)]).toEqual([
      [7, { code: 'overlap-next-day', day: 7, other: 6, at: '01:00' }],
    ]);
    const wrap = week({ 7: day(['20:00', '02:00']), 1: day(['01:00', '09:00']) });
    expect(weekProblems(wrap).get(1)).toMatchObject({ day: 1, other: 7, at: '02:00' });
    const touching = week({ 6: day(['16:00', '01:00']), 7: day(['01:00', '12:00']) });
    expect(weekProblems(touching).size).toBe(0);
  });

  it('takes a store that never closes, and one open once a week', () => {
    const always = [1, 2, 3, 4, 5, 6, 7].map(() => day(['00:00', '00:00']));
    expect(weekProblems(always).size).toBe(0);
    expect(weekProblems(week({ 3: day(['00:00', '00:00']) })).size).toBe(0);
  });

  it('checks a special day against the day before it and the day after it', () => {
    // 2027-01-02 is a Saturday.
    const hours = week({ 6: day(['16:00', '02:00']), 1: day(['06:00', '12:00']) });
    const early = group({ first: '2027-01-03', periods: [{ start: '01:00', end: '05:00' }] });
    const long = group({ first: '2027-01-03', periods: [{ start: '20:00', end: '07:00' }] });
    const shut = group({ first: '2027-01-03' });
    expect(neighbourProblem(early, hours, [early])).toEqual({ side: 'before', at: '02:00' });
    expect(neighbourProblem(long, hours, [long])).toEqual({ side: 'after', at: '07:00' });
    expect(neighbourProblem(shut, hours, [shut])).toBeNull();
  });
});

describe('what a date shows, and what the API refuses', () => {
  it('puts a special day in place of the whole weekday', () => {
    const hours = week({ 7: day(['10:00', '14:00']) });
    const shut = group({ first: '2027-01-03', label: 'Inventory' });
    expect(hoursOn('2027-01-03', hours, [shut])).toMatchObject({ periods: [], label: 'Inventory' });
    expect(hoursOn('2027-01-10', hours, [shut]).periods).toHaveLength(1);
    expect(hoursOn('2027-01-04', hours, [shut]).periods).toHaveLength(0);
  });

  it('puts each refusal back on its row, a range only once', () => {
    const special = [group({ first: '2027-02-08', last: '2027-02-09', label: 'x' })];
    const body = toBody({ own: true, week: week({ 2: day(['09:00', '10:00']) }), special });
    expect(
      serverProblems(
        [
          { path: 'week.0', code: 'overlap' },
          { path: 'week', code: 'too-little-open-time' },
          { path: 'specialDays.0.label', code: 'claim-term' },
          { path: 'specialDays.1.label', code: 'claim-term' },
          { path: 'specialDays', code: 'closed-too-long' },
          { path: 'expectedVersion', code: 'format' },
        ],
        body,
        special,
      ),
    ).toEqual([
      { at: { day: 2 }, code: 'overlap' },
      { at: 'week', code: 'too-little-open-time' },
      { at: { first: '2027-02-08' }, code: 'claim-term' },
      { at: 'special', code: 'closed-too-long' },
      { at: 'page', code: 'format' },
    ]);
  });
});
