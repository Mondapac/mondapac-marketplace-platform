import { type Id, Temporal } from '@mondapac/shared-kernel';
import {
  coursesWith,
  differenceAt,
  differenceDirection,
  differencesInUse,
  isDifferenceBps,
  nextDifferenceStart,
  withDifference,
  type CategoryDifferences,
} from './category-difference';
import { judgeSellerChange, SELLER_RATE_SETTING, wouldNeedMore } from './seller-setting';

const NOW = Temporal.Instant.from('2027-01-10T00:00:00Z');
const LATER = NOW.add({ hours: 24 * 40 });
const LAST = NOW.add({ hours: 24 * 80 });
const [food, dates, medjool] = ['food', 'dates', 'medjool'] as unknown as Id<'Category'>[];
const PATH = [medjool!, dates!, food!];

type Change = readonly [Temporal.Instant, number | null];
const of = (...own: readonly (readonly [Id<'Category'>, ...Change[]])[]): CategoryDifferences =>
  new Map(
    own.map(([category, ...changes]) => [
      category,
      [
        { startsAt: null, value: null },
        ...changes.map(([startsAt, value]) => ({ startsAt, value })),
      ],
    ]),
  );

describe('the difference of a product', () => {
  it('comes from the nearest category that has one', () => {
    const differences = of([food!, [NOW, 300]], [dates!, [NOW, -200]]);
    expect(differenceAt(differences, PATH, NOW)).toBe(-200);
    expect(differenceAt(differences, [food!], NOW)).toBe(300);
    expect(differenceAt(differences, [], NOW)).toBeNull();
    expect(differenceAt(of(), PATH, NOW)).toBeNull();
  });

  it('is none where a category says 0, and the one above again when it has none of its own', () => {
    const differences = of([food!, [NOW, 300]], [dates!, [NOW, 0], [LATER, null]]);
    expect(differenceAt(differences, PATH, NOW)).toBe(0);
    expect(differenceAt(differences, PATH, LATER)).toBe(300);
  });

  it('may change with the start of any category of the path', () => {
    const differences = of([food!, [LATER, 300]], [medjool!, [LAST, 100]]);
    expect(nextDifferenceStart(differences, PATH, NOW)).toEqual(LATER);
    expect(nextDifferenceStart(differences, PATH, LATER)).toEqual(LAST);
    expect(nextDifferenceStart(differences, [dates!], NOW)).toBeNull();
  });

  it('is added to the general rate, within the limits of every rate', () => {
    expect(withDifference(1500, null)).toBe(1500);
    expect(withDifference(1500, 250)).toBe(1750);
    expect(withDifference(200, -500)).toBe(0);
    expect(withDifference(2900, 500)).toBe(3000);
  });
});

describe('what may be asked', () => {
  it.each([-3000, 0, 125, 3000])('%d basis points', (value) => {
    expect(isDifferenceBps(value)).toBe(true);
  });
  it.each([-3001, 3001, 1.5, NaN, '5', null, undefined])('never %p', (value) => {
    expect(isDifferenceBps(value)).toBe(false);
  });
  it('more points are worse for sellers', () => {
    expect(differenceDirection(0, 100)).toBe('worse');
    expect(differenceDirection(-100, -200)).toBe('better');
    expect(differenceDirection(300, 300)).toBe('same');
  });
});

describe("a seller's own rate beside the differences", () => {
  const general = [{ startsAt: null, value: 1500 }];
  const START = NOW.add({ hours: 24 * 5 });

  it('is judged under every difference that holds or is planned', () => {
    const differences = of(
      [food!, [NOW.subtract({ hours: 48 }), 700], [NOW, -500], [LATER, 200]],
      [dates!, [NOW, 0]],
      [medjool!, [NOW, null]],
    );
    // 700 has ended, 0 and none change nothing.
    expect(differencesInUse(differences, NOW)).toEqual([-500, 200]);
  });

  it('needs 30 days when it is better in general but worse in one category', () => {
    const numbers = { before: null, after: 1400 };
    const judge = (differences: readonly number[]) =>
      judgeSellerChange(SELLER_RATE_SETTING, numbers, START, general, NOW, [
        ...coursesWith(general, differences),
      ]);
    expect(judge([])).toMatchObject({ direction: 'better' });
    expect(judge([-500, 200])).toMatchObject({
      direction: 'worse',
      steps: [{ before: 1500, after: 1400 }],
    });
  });

  it('stands in the way of a difference it would have waited longer for', () => {
    const waiting = {
      id: '01990000-0000-7000-8000-000000000001' as Id<'SellerSettingVersion'>,
      sellerId: '01990000-0000-7000-8000-000000000002' as Id<'Seller'>,
      setting: SELLER_RATE_SETTING,
      ...{ number: 1400, noticeHours: 72, startsAt: START, supersedesId: null, createdAt: NOW },
      ...{ scheduledBy: null, reason: null, cancelled: null },
    } as const;
    expect(wouldNeedMore(waiting, null, general, NOW, coursesWith(general, [300]))).toBe(false);
    expect(wouldNeedMore(waiting, null, general, NOW, coursesWith(general, [-300]))).toBe(true);
  });
});
