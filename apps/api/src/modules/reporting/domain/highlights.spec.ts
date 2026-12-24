import type { EngagementDay } from './engagement';
import type { MarketDay } from './facts';
import {
  activeSellersHighlightOf,
  onTimeHighlightOf,
  topCategoryHighlightOf,
  viewersWhoPaidOf,
} from './highlights';

const NA = { value: 0, direction: 'flat', state: 'na' };
const day = (viewed: number, paid: number): EngagementDay => ({
  day: '2026-11-22' as MarketDay,
  viewed,
  carted: paid,
  checkedOut: paid,
  paid,
});
const total = (salesAmount: bigint, orders: number) => ({ salesAmount, orders });

describe('the figures of the analytics highlights', () => {
  it('has no change against too few, and no rate of nothing', () => {
    expect(
      onTimeHighlightOf(
        { ordersShipped: 0, onTimeRateBp: null },
        { ordersShipped: 9, onTimeRateBp: 9_000 },
      ),
    ).toEqual({ shipped: 0, rateBp: null, previousRateBp: 9_000, change: NA });
    expect(
      onTimeHighlightOf(
        { ordersShipped: 9, onTimeRateBp: 9_000 },
        { ordersShipped: 4, onTimeRateBp: 5_000 },
      ).change,
    ).toEqual(NA);
    expect(activeSellersHighlightOf(9, 4).change).toEqual(NA);
  });

  it.each([
    ['under 20 viewers', [day(19, 10)], [], { status: 'not-enough-data', minimum: 20 }],
    [
      'under 5 who paid',
      [day(100, 4)],
      [day(100, 10)],
      { status: 'available', rateBp: null, previousRateBp: 1_000, change: NA },
    ],
    [
      'too few before',
      [day(100, 12)],
      [day(19, 10)],
      { status: 'available', rateBp: 1_200, previousRateBp: null, change: NA },
    ],
    [
      'days that add up',
      [day(60, 6), day(40, 6)],
      [day(100, 10)],
      {
        status: 'available',
        rateBp: 1_200,
        previousRateBp: 1_000,
        change: { value: 200, direction: 'up', state: 'ok' },
      },
    ],
  ])('holds the viewers who paid back where the funnel does: %s', (_case, now, before, out) => {
    expect(viewersWhoPaidOf(now, before)).toEqual(out);
  });

  it('holds the top category back below five orders, now or before', () => {
    const top = { categoryId: 'meat', salesAmount: 600n };
    expect(topCategoryHighlightOf(top, total(800n, 4), total(1n, 1), total(9n, 9))).toEqual({
      status: 'not-enough-data',
      orders: 4,
      minimum: 5,
    });
    expect(topCategoryHighlightOf(top, total(800n, 5), total(1n, 1), total(9n, 4))).toEqual({
      status: 'available',
      categoryId: 'meat',
      salesWithTax: 600n,
      shareBp: 7_500,
      previousShareBp: null,
      change: NA,
    });
    // New this period: it had no share before, which is a real 0.
    expect(topCategoryHighlightOf(top, total(800n, 5), total(0n, 0), total(9n, 9))).toMatchObject({
      previousShareBp: 0,
      change: { value: 7_500, direction: 'up', state: 'ok' },
    });
  });
});
