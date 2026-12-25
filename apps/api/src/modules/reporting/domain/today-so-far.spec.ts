import { Temporal } from '@mondapac/shared-kernel';
import { marketDayOf } from './facts';
import { todayOrdersOf, todaySalesOf, todayWindowOf } from './today-so-far';

// "Today so far" (dashboard v3, PR 2): today up to now against the same weekday last week up to the
// same time on the clock, also over a daylight-saving change, and no percentage on a handful of
// orders.

const at = (text: string) => Temporal.Instant.from(text);
const windowOf = (now: string, zone: string) => {
  const { timezone, until, today, lastWeek } = todayWindowOf(at(now), zone);
  expect(timezone).toBe(zone);
  expect(until.toString()).toBe(at(now).toString());
  expect(today.before).toBeNull();
  return { today: today.day, day: lastWeek.day, before: lastWeek.before.toString() };
};

describe('todayWindowOf', () => {
  it.each([
    // Neither zone has daylight saving: exactly seven times 24 hours.
    [
      'Australia/Brisbane',
      '2026-12-26T02:30:00Z',
      '2026-12-26',
      '2026-12-19',
      '2026-12-19T02:30:00Z',
    ],
    ['Asia/Tokyo', '2026-12-26T02:30:00Z', '2026-12-26', '2026-12-19', '2026-12-19T02:30:00Z'],
    // The Market's day, not the UTC one: the 26th in Brisbane while UTC is on the 25th.
    [
      'Australia/Brisbane',
      '2026-12-25T14:30:00Z',
      '2026-12-26',
      '2026-12-19',
      '2026-12-18T14:30:00Z',
    ],
    // A year ends in between.
    [
      'Australia/Brisbane',
      '2027-01-03T02:00:00Z',
      '2027-01-03',
      '2026-12-27',
      '2026-12-27T02:00:00Z',
    ],
  ])('%s at %s', (zone, now, today, day, before) => {
    expect(windowOf(now, zone)).toEqual({ today, day, before });
  });

  it('at midnight nothing of last week counts yet', () => {
    expect(windowOf('2026-12-25T14:00:00Z', 'Australia/Brisbane')).toEqual({
      today: '2026-12-26',
      day: '2026-12-19',
      before: '2026-12-18T14:00:00Z',
    });
  });

  // Sydney goes forward on Sunday 4 October 2026 (02:00 to 03:00) and back on 5 April (03:00 to 02:00).
  it('keeps the clock time when the clocks changed during the week', () => {
    // 14:00 on Monday (+11) against 14:00 a week before (+10): 167 hours apart, not 168.
    expect(windowOf('2026-10-05T03:00:00Z', 'Australia/Sydney')).toEqual({
      today: '2026-10-05',
      day: '2026-09-28',
      before: '2026-09-28T04:00:00Z',
    });
    // 14:00 on Monday (+10) against 14:00 a week before (+11).
    expect(windowOf('2026-04-06T04:00:00Z', 'Australia/Sydney')).toEqual({
      today: '2026-04-06',
      day: '2026-03-30',
      before: '2026-03-30T03:00:00Z',
    });
  });

  it('reads a time that last week skipped as the clock showed it then (02:30 is 03:30)', () => {
    expect(windowOf('2026-10-10T15:30:00Z', 'Australia/Sydney')).toEqual({
      today: '2026-10-11',
      day: '2026-10-04',
      before: '2026-10-03T16:30:00Z',
    });
  });

  it('takes the first of a time that last week had twice', () => {
    expect(windowOf('2026-04-11T16:30:00Z', 'Australia/Sydney')).toEqual({
      today: '2026-04-12',
      day: '2026-04-05',
      before: '2026-04-04T15:30:00Z',
    });
  });

  // Santiago changes its clocks at midnight: 5 September 2026 ends at 01:00 on the 6th, and 4 April
  // has 23:00 to 24:00 twice. The cut must stay on the day it is compared with (`paid_day`).
  it.each([
    ['2026-09-13T03:30:00Z', '2026-09-06', '2026-09-06T04:30:00Z'],
    ['2026-04-12T03:30:00Z', '2026-04-04', '2026-04-05T02:30:00Z'],
  ])('keeps the cut on its day when the clocks change at midnight (%s)', (now, day, before) => {
    const { lastWeek } = todayWindowOf(at(now), 'America/Santiago');
    expect([lastWeek.day, lastWeek.before.toString()]).toEqual([day, before]);
    expect(marketDayOf(lastWeek.before, 'America/Santiago')).toBe(day);
  });

  it('compares both of today’s two 02:30 with last week’s only one', () => {
    const lastWeek = { today: '2026-04-05', day: '2026-03-29', before: '2026-03-28T15:30:00Z' };
    expect(windowOf('2026-04-04T15:30:00Z', 'Australia/Sydney')).toEqual(lastWeek);
    expect(windowOf('2026-04-04T16:30:00Z', 'Australia/Sydney')).toEqual(lastWeek);
  });
});

const NA = { value: 0, direction: 'flat', state: 'na' };

describe('the change', () => {
  const sales = (sellerOrders: number, goodsAmount: bigint) => ({ sellerOrders, goodsAmount });
  const orders = (sellerOrders: number, firstTimeBuyers: number) => ({
    sellerOrders,
    firstTimeBuyers,
  });

  it('is given from 5 paid seller orders on both sides, the values always', () => {
    expect(todaySalesOf(sales(5, 15_000n), sales(5, 10_000n))).toEqual({
      value: 15_000n,
      previous: 10_000n,
      change: { value: 5000, direction: 'up', state: 'ok' },
      naReason: null,
    });
    expect(todaySalesOf(sales(4, 15_000n), sales(5, 10_000n))).toEqual({
      value: 15_000n,
      previous: 10_000n,
      change: NA,
      naReason: 'too-few-orders',
    });
    expect(todaySalesOf(sales(5, 15_000n), sales(4, 10_000n)).change).toEqual(NA);
    expect(todaySalesOf(sales(5, 15_000n), sales(5, 9_999n))).toMatchObject({
      change: NA,
      naReason: 'small-base',
    });
    expect(todaySalesOf(sales(0, 0n), sales(0, 0n))).toEqual({
      value: 0n,
      previous: 0n,
      change: NA,
      naReason: 'too-few-orders',
    });
  });

  it('of the orders and of the first-time buyers, each on its own base too', () => {
    expect(todayOrdersOf(orders(6, 6), orders(8, 5))).toEqual({
      orders: {
        value: 6,
        previous: 8,
        change: { value: -2500, direction: 'down', state: 'ok' },
        naReason: null,
      },
      firstTimeBuyers: {
        value: 6,
        previous: 5,
        change: { value: 2000, direction: 'up', state: 'ok' },
        naReason: null,
      },
    });
    // Enough orders, too few first-time buyers last week.
    expect(todayOrdersOf(orders(6, 6), orders(8, 4)).firstTimeBuyers).toEqual({
      value: 6,
      previous: 4,
      change: NA,
      naReason: 'small-base',
    });
    // Too few orders today: neither has a percentage.
    const early = todayOrdersOf(orders(4, 4), orders(80, 40));
    expect([early.orders.change, early.firstTimeBuyers.change]).toEqual([NA, NA]);
    expect(early.firstTimeBuyers.naReason).toBe('too-few-orders');
  });
});
