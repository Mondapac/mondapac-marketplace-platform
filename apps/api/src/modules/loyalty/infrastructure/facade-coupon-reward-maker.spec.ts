import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { PromotionsPointsFacade } from '../../promotions';
import { FacadeCouponRewardMaker } from './facade-coupon-reward-maker';

const T0 = Temporal.Instant.from('2027-03-01T09:00:00Z');
const uuid = <K extends string>(n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<K>;
const COUPON = { kind: 'COUPON', amountMinor: 500n, minSpendMinor: 3000n, days: 30 } as const;
const DELIVERY = { kind: 'FREE_DELIVERY', minSpendMinor: 0n, days: 60 } as const;
const AMOUNT_GIFT = { kind: 'AMOUNT', amountMinor: 500n, minSpendMinor: 3000n };
const DELIVERY_GIFT = { kind: 'FREE_DELIVERY', minSpendMinor: 0n };

describe.each([
  ['AU', 'AUD'],
  ['ZZ', 'JPY'],
])('a coupon or a free delivery as a reward in market %s', (code, currency) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'system');
  const promotions = {
    canGive: jest.fn<
      ReturnType<PromotionsPointsFacade['canGive']>,
      Parameters<PromotionsPointsFacade['canGive']>
    >(),
    makeCoupon: jest.fn<
      ReturnType<PromotionsPointsFacade['makeCoupon']>,
      Parameters<PromotionsPointsFacade['makeCoupon']>
    >(),
  };
  const maker = new FacadeCouponRewardMaker(promotions);
  const make = (benefit: typeof COUPON | typeof DELIVERY) =>
    maker.make(context, {
      redemptionId: uuid(2),
      accountId: uuid(1),
      currency,
      benefit,
      requestedAt: T0,
    });
  beforeEach(() => jest.resetAllMocks());

  it.each([
    [COUPON, AMOUNT_GIFT],
    [DELIVERY, DELIVERY_GIFT],
  ])('asks for $kind with the redemption as its key', async (benefit, gift) => {
    promotions.makeCoupon.mockResolvedValue(ok({ outcome: 'made', couponId: uuid(9) }));
    expect(await make(benefit)).toEqual(ok({ madeId: uuid(9) }));
    expect(promotions.makeCoupon).toHaveBeenCalledWith(context, {
      redemptionId: uuid(2),
      accountId: uuid(1),
      currency,
      gift,
      days: benefit.days,
      requestedAt: T0,
    });
  });

  it('gives the points back only when nothing was made, and asks again after anything else', async () => {
    promotions.makeCoupon.mockResolvedValue(ok({ outcome: 'refused', reason: 'no' }));
    expect(await make(COUPON)).toEqual(err({ retry: false, code: 'no' }));
    promotions.makeCoupon.mockResolvedValue(err({ code: 'promotions.unavailable' }));
    expect(await make(COUPON)).toEqual(err({ retry: true, code: 'promotions.unavailable' }));
    promotions.makeCoupon.mockRejectedValue(new Error('down'));
    await expect(make(COUPON)).rejects.toThrow('down');
  });

  it('offers what promotions could give, and nothing when that cannot be told', async () => {
    const offered = () => maker.offered(context, [COUPON, DELIVERY]);
    promotions.canGive.mockResolvedValue(ok([true, false]));
    expect(await offered()).toEqual([true, false]);
    expect(promotions.canGive).toHaveBeenCalledWith(context, [AMOUNT_GIFT, DELIVERY_GIFT]);
    promotions.canGive.mockResolvedValue(err({ code: 'access.denied' }));
    expect(await offered()).toEqual([false, false]);
    promotions.canGive.mockRejectedValue(new Error('down'));
    expect(await offered()).toEqual([false, false]);
  });
});
