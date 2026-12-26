import { Temporal } from '@mondapac/shared-kernel';
import { isAnswerLate, reviewDueAt, type ReviewAnswerRule } from './review-due-time';

const day = (text: string) => Temporal.PlainDate.from(text);
const rule = (over: Partial<ReviewAnswerRule> = {}): ReviewAnswerRule => ({
  days: 2,
  weekdays: [1, 2, 3, 4, 5],
  cutOff: Temporal.PlainTime.from('17:00'),
  holidays: ['2026-12-25', '2026-12-26', '2026-12-28', '2027-01-01', '2028-01-26'].map(day),
  timezone: 'Australia/Brisbane',
  ...over,
});
/** The due time on the clock of the rule's zone, for a submission on that clock. */
const due = (submitted: string, over: Partial<ReviewAnswerRule> = {}) => {
  const one = rule(over);
  const at = Temporal.PlainDateTime.from(submitted).toZonedDateTime(one.timezone).toInstant();
  const answer = reviewDueAt(at, one);
  return answer?.toZonedDateTimeISO(one.timezone).toPlainDateTime().toString() ?? null;
};

describe('reviewDueAt', () => {
  it.each([
    // 2026-12-14 is a Monday.
    ['the day of submission does not count', '2026-12-14T09:00', '2026-12-16T23:59:59'],
    ['over a weekend', '2026-12-11T09:00', '2026-12-15T23:59:59'],
    ['on a Saturday', '2026-12-12T09:00', '2026-12-15T23:59:59'],
    ['on a Sunday evening, where no cut-off applies', '2026-12-13T20:00', '2026-12-15T23:59:59'],
    ['over holidays and a weekend', '2026-12-24T09:00', '2026-12-30T23:59:59'],
    ['on a holiday', '2026-12-25T09:00', '2026-12-30T23:59:59'],
    ['one minute before the cut-off', '2026-12-14T16:59', '2026-12-16T23:59:59'],
    ['at the cut-off, as if sent the next day', '2026-12-14T17:00', '2026-12-17T23:59:59'],
    [
      'after the cut-off on a Friday, as on the Saturday',
      '2026-12-11T18:00',
      '2026-12-15T23:59:59',
    ],
  ])('%s', (_name, submitted, expected) => {
    expect(due(submitted)).toBe(expected);
  });

  it('follows the number of days, the weekdays and the cut-off of the Market', () => {
    const shop = {
      days: 3,
      weekdays: [1, 2, 3, 4, 5, 6],
      cutOff: Temporal.PlainTime.from('15:00'),
      timezone: 'Asia/Tokyo',
    };
    // Thursday: Friday, Saturday, Monday.
    expect(due('2026-12-10T14:00', shop)).toBe('2026-12-14T23:59:59');
    expect(due('2026-12-10T15:00', shop)).toBe('2026-12-15T23:59:59');
  });

  it('reads the day on the clock of the Market, whatever the day in UTC', () => {
    // 08:30 on Tuesday in Brisbane is still Monday in UTC.
    const at = Temporal.Instant.from('2026-12-14T22:30:00Z');
    expect(reviewDueAt(at, rule())?.toString()).toBe('2026-12-17T13:59:59Z');
  });

  it('ends at the end of the local day when the clocks change on it', () => {
    const sydney = { timezone: 'Australia/Sydney' };
    // Clocks go back on Sunday 4 April 2027 and forward on Sunday 3 October 2027.
    expect(due('2027-04-02T09:00', sydney)).toBe('2027-04-06T23:59:59');
    expect(due('2027-10-01T09:00', sydney)).toBe('2027-10-05T23:59:59');
    const everyDay = { ...sydney, days: 1, weekdays: [1, 2, 3, 4, 5, 6, 7] };
    const instantOf = (submitted: string) =>
      reviewDueAt(
        Temporal.PlainDateTime.from(submitted).toZonedDateTime('Australia/Sydney').toInstant(),
        rule(everyDay),
      )?.toString();
    // The last day itself has 25 and 23 hours.
    expect(instantOf('2027-04-03T09:00')).toBe('2027-04-04T13:59:59Z');
    expect(instantOf('2027-10-02T09:00')).toBe('2027-10-03T12:59:59Z');
  });

  it('gives a real instant where midnight does not exist on the day after', () => {
    // Clocks in Santiago skip 00:00 to 01:00 on Sunday 5 September 2027.
    const santiago = { timezone: 'America/Santiago', days: 1, weekdays: [6] };
    expect(due('2027-09-03T09:00', santiago)).toBe('2027-09-04T23:59:59');
  });

  it('gives none after the last holiday the Market knows', () => {
    expect(due('2028-01-24T09:00')).toBeNull();
    expect(due('2026-12-14T09:00', { holidays: [] })).toBeNull();
    // The order of the list does not matter.
    expect(due('2026-12-14T09:00', { holidays: [day('2027-01-01'), day('2026-12-15')] })).toBe(
      '2026-12-17T23:59:59',
    );
  });

  it.each([
    ['no days', { days: 0 }],
    ['half a day', { days: 1.5 }],
    ['no weekday', { weekdays: [] }],
  ])('gives none for a rule with %s', (_name, over) => {
    expect(due('2026-12-14T09:00', over)).toBeNull();
  });
});

describe('isAnswerLate', () => {
  // The end of Tuesday 29 December 2026 in Brisbane.
  const dueAt = Temporal.Instant.from('2026-12-29T13:59:59Z');

  it.each([
    ["the Market's own zone", 'Australia/Brisbane', '2026-12-30T00:00'],
    ['a zone ahead of it, where it reads as Wednesday', 'Australia/Sydney', '2026-12-31T00:00'],
    ['a zone behind it, where it reads as Tuesday', 'Australia/Perth', '2026-12-30T00:00'],
  ])('is late once the day the seller was told is over, in %s', (_name, zone, from) => {
    const late = Temporal.PlainDateTime.from(from).toZonedDateTime(zone).toInstant();
    expect(isAnswerLate(dueAt, zone, late.subtract({ nanoseconds: 1 }))).toBe(false);
    expect(isAnswerLate(dueAt, zone, late)).toBe(true);
  });
});
