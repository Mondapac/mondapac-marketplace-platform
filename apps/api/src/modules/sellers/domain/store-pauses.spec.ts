import { Temporal } from '@mondapac/shared-kernel';
import { pauseTotals, type PastPause } from './store-pauses';
import type { StoreSchedule } from './store-schedule';

// The total pause of the last 30 days (ADR-0064 decision 10), pure.

const ZONE = 'Australia/Sydney';
const NOW = Temporal.Instant.from('2027-05-01T02:00:00Z');
const at = (text: string) => Temporal.Instant.from(text);
/** Every day 9:00 to 17:00 on the store's clock. */
const schedule: StoreSchedule = {
  zone: ZONE,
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
};
const local = (date: string, time: string) =>
  Temporal.PlainDateTime.from(`${date}T${time}`).toZonedDateTime(ZONE).toInstant();
const pause = (
  startsAt: Temporal.Instant,
  until: Temporal.Instant,
  over: Partial<PastPause> = {},
): PastPause => ({ startsAt, until, endedAt: null, reason: 'other', ...over });

describe('pauseTotals', () => {
  it('is zero without a pause, over exactly 30 days', () => {
    expect(pauseTotals([], schedule, NOW)).toEqual({
      from: at('2027-04-01T02:00:00Z'),
      to: NOW,
      count: 0,
      minutes: 0,
      openMinutes: 0,
      reasons: [],
    });
  });

  it('counts the clock and, apart, the part inside opening hours', () => {
    // From 16:00 until the next opening at 9:00: seventeen hours, one of them open.
    const total = pauseTotals(
      [pause(local('2027-04-10', '16:00'), local('2027-04-11', '09:00'))],
      schedule,
      NOW,
    );
    expect(total).toMatchObject({ count: 1, minutes: 17 * 60, openMinutes: 60 });
  });

  it('ends a pause when a member did, and one that ran out at its own end', () => {
    const start = local('2027-04-10', '10:00');
    const total = pauseTotals(
      [
        pause(start, start.add({ hours: 3 }), { endedAt: start.add({ minutes: 20 }) }),
        // Closed days later, when the store set something else: it ran out after an hour.
        pause(start.add({ hours: 24 }), start.add({ hours: 25 }), {
          endedAt: start.add({ hours: 90 }),
        }),
      ],
      schedule,
      NOW,
    );
    expect(total).toMatchObject({ count: 2, minutes: 80, openMinutes: 80 });
  });

  it('cuts a pause to the window and to now', () => {
    const total = pauseTotals(
      [
        pause(NOW.subtract({ minutes: 30 }), NOW.add({ hours: 5 })),
        pause(at('2027-04-01T00:00:00Z'), at('2027-04-01T02:15:00Z')),
        pause(at('2027-03-31T00:00:00Z'), at('2027-04-01T02:00:00Z')),
      ],
      schedule,
      NOW,
    );
    expect(total).toMatchObject({ count: 2, minutes: 45 });
  });

  it('adds up each reason, longest first', () => {
    const start = local('2027-04-10', '10:00');
    const of = (hours: number, minutes: number, reason: PastPause['reason']) =>
      pause(start.add({ hours }), start.add({ hours, minutes }), { reason });
    const total = pauseTotals(
      [of(0, 10, 'equipment'), of(1, 30, 'short-staffed'), of(2, 15, 'equipment')],
      schedule,
      NOW,
    );
    expect(total.reasons).toEqual([
      { reason: 'short-staffed', count: 1, minutes: 30 },
      { reason: 'equipment', count: 2, minutes: 25 },
    ]);
  });

  it('counts real time through a clock change', () => {
    // Sydney goes back an hour at 3:00 on 4 April 2027: midnight to 9:00 is ten hours.
    const total = pauseTotals(
      [pause(local('2027-04-04', '00:00'), local('2027-04-04', '09:00'))],
      schedule,
      NOW,
    );
    expect(total).toMatchObject({ minutes: 600, openMinutes: 0 });
  });

  it('counts a pause that replaced another once each, with no minute twice', () => {
    const start = local('2027-04-10', '10:00');
    const replaced = start.add({ minutes: 25 });
    const total = pauseTotals(
      [
        pause(replaced, replaced.add({ hours: 1 }), { reason: 'equipment' }),
        pause(start, start.add({ hours: 2 }), { endedAt: replaced }),
      ],
      schedule,
      NOW,
    );
    expect(total).toMatchObject({ count: 2, minutes: 85, openMinutes: 85 });
  });

  it('keeps the open part of a pause that a closing for days overlaps', () => {
    const total = pauseTotals(
      [pause(local('2027-04-10', '10:00'), local('2027-04-10', '18:00'))],
      {
        ...schedule,
        closedDays: {
          firstDate: Temporal.PlainDate.from('2027-04-10'),
          lastDate: Temporal.PlainDate.from('2027-04-12'),
          startsAt: local('2027-04-10', '12:00'),
          message: null,
        },
      },
      NOW,
    );
    expect(total).toMatchObject({ count: 1, minutes: 480, openMinutes: 420 });
  });

  it('counts a special day by its own hours', () => {
    const date = Temporal.PlainDate.from('2027-04-10');
    const total = pauseTotals(
      [pause(local('2027-04-10', '10:00'), local('2027-04-10', '12:00'))],
      { ...schedule, specialDays: [{ date, periods: [], label: null }] },
      NOW,
    );
    expect(total).toMatchObject({ minutes: 120, openMinutes: 0 });
  });
});
