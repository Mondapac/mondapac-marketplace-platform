import type { BenefitUse } from '../version-content';
import { bestBenefits, compareBenefit } from './best-benefit';

// A member of two programs gets the better of two benefits of a kind, never their sum.

const context = { currency: 'AUD' };
const money = (amountMinor: number) => ({ amountMinor, currency: 'AUD' });
const photos = (cutoutMode: string, cutoutsPerMonth: number): BenefitUse => ({
  key: 'catalog.photo-studio',
  value: { cutoutMode, cutoutsPerMonth, whenLimitReached: 'no-cutout' },
});

describe('compareBenefit', () => {
  it.each([
    ['delivery.free', { minimum: money(7_900), perMonth: 8 }, { minimum: money(9_900) }],
    ['delivery.free', { minimum: money(7_900) }, { minimum: money(7_900), perMonth: 8 }],
    [
      'delivery.free',
      { minimum: money(7_900), perMonth: null },
      { minimum: money(7_900), perMonth: 8 },
    ],
    [
      'delivery.discount',
      { rateBps: 4_000, when: 'below-free-delivery' },
      { rateBps: 2_000, when: 'always' },
    ],
    [
      'delivery.discount',
      { rateBps: 2_000, when: 'always' },
      { rateBps: 2_000, when: 'below-free-delivery' },
    ],
    ['commission.rate', { rateBps: 1_500 }, { rateBps: 1_800 }],
    ['store.limits', { products: null }, { products: 1_000_000 }],
    [
      'wallet.member-day',
      { rateBps: 500, weekdays: ['WED'], perOrder: money(500) },
      { rateBps: 300, weekdays: ['WED', 'SUN'], perOrder: money(900) },
    ],
    [
      'promotions.coupon-pack',
      { amount: money(500), count: 12, minOrder: money(0), validDays: 30 },
      { amount: money(500), count: 12, minOrder: money(100), validDays: 60 },
    ],
    [
      'catalog.photo-studio',
      { cutoutMode: 'automatic', cutoutsPerMonth: 1 },
      { cutoutMode: 'manual', cutoutsPerMonth: 90 },
    ],
  ] as const)('%s: the first is better, in both orders', (key, better, worse) => {
    expect(compareBenefit(key, better, worse)).toBe(1);
    expect(compareBenefit(key, worse, better)).toBe(-1);
    expect(compareBenefit(key, better, better)).toBe(0);
  });
});

describe('bestBenefits', () => {
  it('gives one whole value of a kind and says which plan it is from', () => {
    const given = [
      { from: 'a', benefits: [photos('manual', 500)] },
      { from: 'b', benefits: [photos('automatic', 20)] },
    ];
    for (const plans of [given, [...given].reverse()]) {
      expect(bestBenefits(plans, context)).toEqual([
        {
          key: 'catalog.photo-studio',
          value: { cutoutMode: 'automatic', cutoutsPerMonth: 20, whenLimitReached: 'no-cutout' },
          from: 'b',
        },
      ]);
    }
  });

  it('gives nothing for a piece that does not work yet, an unknown one or a broken value', () => {
    const benefits: BenefitUse[] = [
      { key: 'delivery.free', value: { minimum: money(100), perMonth: null } },
      { key: 'gone.piece', value: {} },
      { key: 'catalog.photo-studio', value: { cutoutMode: 'magic' } },
    ];
    expect(bestBenefits([{ from: 'a', benefits }], context)).toEqual([]);
    expect(
      bestBenefits(
        [
          { from: 'a', benefits },
          { from: 'b', benefits: [photos('off', 0)] },
        ],
        context,
      ),
    ).toMatchObject([{ from: 'b' }]);
  });
});
