import { estimatePlan, parseAssumptions, type EstimateAssumptions } from './plan-estimate';
import { plainContent, type BenefitUse, type DraftContent } from './version-content';

const aud = (amountMinor: number) => ({ amountMinor, currency: 'AUD' });
const plan = (...benefits: BenefitUse[]): DraftContent => ({
  ...plainContent('Gold', benefits),
  offers: [],
});
/** 100 members with 400 orders of A$90 a month, A$12 for a delivery, 15% commission. */
const ASSUMED: EstimateAssumptions = {
  members: 100,
  ordersPerMonth: 400,
  averageOrderMinor: 9_000,
  deliveryCostMinor: 1_200,
  commissionBps: 1_500,
};
const free = (minimum: number, perMonth: number | null) => ({
  key: 'delivery.free',
  value: { minimum: aud(minimum), perMonth },
});

describe('estimatePlan', () => {
  it('is the commission alone for a plan that costs nothing', () => {
    expect(estimatePlan(plan(), 'buyer', ASSUMED)).toEqual({
      commissionMinor: 540_000,
      deliveryMinor: 0,
      creditMinor: 0,
      couponsMinor: 0,
      resultMinor: 540_000,
    });
  });

  it('takes free delivery off, up to the monthly number of each member', () => {
    const of = (use: BenefitUse) => estimatePlan(plan(use), 'buyer', ASSUMED).deliveryMinor;
    expect(of(free(7_900, null))).toBe(480_000);
    expect(of(free(7_900, 2))).toBe(240_000);
    expect(of(free(9_100, null))).toBe(0);
  });

  it('adds the delivery discount to the orders that are not free', () => {
    const discount = (when: string) => ({
      key: 'delivery.discount',
      value: { rateBps: 4_000, when },
    });
    const of = (...uses: BenefitUse[]) =>
      estimatePlan(plan(...uses), 'buyer', ASSUMED).deliveryMinor;
    expect(of(free(9_100, null), discount('below-free-delivery'))).toBe(192_000);
    expect(of(free(7_900, null), discount('below-free-delivery'))).toBe(480_000);
    expect(of(free(7_900, 2), discount('always'))).toBe(240_000 + 96_000);
  });

  it('takes the member day by its share of the week and its cap, and every coupon as used', () => {
    const day = {
      key: 'wallet.member-day',
      value: { rateBps: 500, weekdays: ['WED'], perOrder: aud(400) },
    };
    const pack = {
      key: 'promotions.coupon-pack',
      value: { count: 12, everyMonths: 1, amount: aud(500), minOrder: aud(6_000), validDays: 31 },
    };
    // 5% of A$90 is A$4.50, capped at A$4: 400 orders / 7 days x A$4.
    expect(estimatePlan(plan(day, pack), 'buyer', ASSUMED)).toMatchObject({
      creditMinor: 22_857,
      couponsMinor: 50_000,
      resultMinor: 540_000 - 22_857 - 50_000,
    });
  });

  it('may be below zero', () => {
    const low = { ...ASSUMED, commissionBps: 500 };
    expect(estimatePlan(plan(free(1, null)), 'buyer', low).resultMinor).toBe(180_000 - 480_000);
  });

  it("uses a seller plan's own commission", () => {
    const rate = { key: 'commission.rate', value: { rateBps: 1_800 } };
    expect(estimatePlan(plan(rate), 'seller', ASSUMED).commissionMinor).toBe(648_000);
  });

  it('stays exact at the largest numbers it takes', () => {
    const most = {
      members: 1_000_000,
      ordersPerMonth: 1_000_000,
      averageOrderMinor: 100_000_000,
      deliveryCostMinor: 1_000_000,
      commissionBps: 10_000,
    };
    expect(parseAssumptions(most)).toEqual(most);
    expect(estimatePlan(plan(), 'buyer', most).commissionMinor).toBe(1e14);
  });
});

describe('parseAssumptions', () => {
  it('takes every number once, whole and within its bounds, and nothing else', () => {
    expect(parseAssumptions(ASSUMED)).toEqual(ASSUMED);
    expect(parseAssumptions(null)).toEqual([{ path: 'assumptions', code: 'type' }]);
    expect(parseAssumptions({ ...ASSUMED, members: -1, commissionBps: 0.5, other: 1 })).toEqual([
      { path: 'assumptions', code: 'unknown-field' },
      { path: 'assumptions.members', code: 'range' },
      { path: 'assumptions.commissionBps', code: 'type' },
    ]);
  });
});
