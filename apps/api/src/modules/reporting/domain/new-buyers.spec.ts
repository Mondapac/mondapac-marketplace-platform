import {
  boughtAgainGroup,
  boughtAgainOf,
  firstOrderEffectOf,
  friendInvitesOf,
  newBuyersOf,
  type BuyerCounts,
} from './new-buyers';
import type { MarketDay } from './facts';
import type { DayRange, ResolvedPeriod } from './period';

const range = (from: string, to: string): DayRange => ({
  from: from as MarketDay,
  to: to as MarketDay,
});
const period = (from: string, to: string, days: number) =>
  ({ id: 'custom', current: range(from, to), previous: range(from, to), days }) as ResolvedPeriod;
const GROUP = range('2026-10-16', '2026-10-22');

describe('boughtAgainGroup', () => {
  it('is as long as the period and ends 30 days before the last complete Market day', () => {
    // The period runs to today, which is not over: yesterday is the last complete day.
    expect(
      boughtAgainGroup(period('2026-11-16', '2026-11-22', 7), '2026-11-22' as MarketDay),
    ).toEqual(range('2026-10-16', '2026-10-22'));
    // One that ended before it ends 30 days before its own last day.
    expect(
      boughtAgainGroup(period('2026-10-01', '2026-10-31', 31), '2026-11-22' as MarketDay),
    ).toEqual(range('2026-09-01', '2026-10-01'));
  });
});

describe('boughtAgainOf', () => {
  it('tells the group in every state, and never a rate over fewer than five buyers', () => {
    const base = { withinDays: 30, group: GROUP };
    expect(boughtAgainOf(GROUP, { buyers: 5, boughtAgain: 2 })).toEqual({
      ...base,
      status: 'available',
      buyers: 5,
      boughtAgain: 2,
      rateBp: 4000,
    });
    for (const buyers of [0, 4]) {
      expect(boughtAgainOf(GROUP, { buyers, boughtAgain: 0 })).toEqual({
        ...base,
        status: 'not-enough-data',
        minimum: 5,
      });
    }
    expect(boughtAgainOf(GROUP, null)).toEqual({ ...base, status: 'unavailable' });
    expect(() => boughtAgainOf(GROUP, { buyers: 5, boughtAgain: 6 })).toThrow(RangeError);
  });
});

describe('firstOrderEffectOf', () => {
  const used = { on: true, historyRead: true, orders: 6, cost: 1_000n, newBuyers: 8 };

  it('answers the cost per new buyer and the share of first orders that used it', () => {
    expect(firstOrderEffectOf(used)).toEqual({
      status: 'available',
      costPerNewBuyer: 125n,
      orders: 6,
      shareBp: 7500,
    });
  });

  it('is absent only when it is off and nobody used it in the period', () => {
    expect(firstOrderEffectOf({ ...used, on: false, orders: 0, cost: 0n })).toBeNull();
    // Switched off since: its past cost still shows (C8).
    expect(firstOrderEffectOf({ ...used, on: false })).toMatchObject({ status: 'available' });
    expect(firstOrderEffectOf({ ...used, orders: 0, cost: 0n })).toMatchObject({
      costPerNewBuyer: 0n,
      shareBp: 0,
    });
  });

  it('says preparing while older uses are read, and not enough data below five new buyers', () => {
    expect(firstOrderEffectOf({ ...used, historyRead: false })).toEqual({ status: 'preparing' });
    expect(firstOrderEffectOf({ ...used, newBuyers: 4 })).toEqual({
      status: 'not-enough-data',
      minimum: 5,
    });
    expect(firstOrderEffectOf({ ...used, newBuyers: 0 })).toMatchObject({
      status: 'not-enough-data',
    });
  });
});

describe('friendInvitesOf', () => {
  it('has no line for nobody, holds back 1 to 4, and never tells more than the new buyers', () => {
    expect(friendInvitesOf(0, 9)).toBeNull();
    for (const few of [1, 4]) {
      expect(friendInvitesOf(few, 9)).toEqual({ status: 'not-enough-data', minimum: 5 });
    }
    expect(friendInvitesOf(5, 20)).toEqual({ status: 'available', buyers: 5, shareBp: 2500 });
    // Counted a moment apart.
    expect(friendInvitesOf(9, 8)).toEqual({ status: 'available', buyers: 8, shareBp: 10_000 });
    expect(friendInvitesOf(9, 0)).toMatchObject({ status: 'not-enough-data' });
    expect(friendInvitesOf(null, 9)).toEqual({ status: 'unavailable' });
  });
});

describe('newBuyersOf', () => {
  const counts = (newBuyers: number): BuyerCounts => ({
    newBuyers,
    firstOrders: 9,
    repeatOrders: 4,
    unknownOrders: 2,
  });

  it('keeps the orders of an unknown buyer apart and has no change below five before', () => {
    const again = boughtAgainOf(GROUP, null);
    expect(newBuyersOf(counts(8), counts(4), again, null, null)).toEqual({
      newBuyers: 8,
      previousNewBuyers: 4,
      change: expect.objectContaining({ state: 'na' }) as unknown,
      orders: { first: 9, repeat: 4, unknown: 2 },
      boughtAgain: again,
      firstOrderDiscount: null,
      friendInvites: null,
    });
    expect(newBuyersOf(counts(8), counts(5), again, null, null).change).toEqual({
      value: 6000,
      direction: 'up',
      state: 'ok',
    });
  });
});
