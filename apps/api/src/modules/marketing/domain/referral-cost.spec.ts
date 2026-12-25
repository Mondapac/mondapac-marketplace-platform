import { shopReferralCost, type OrderMargin } from './referral-cost';
import type { SellerReferralTerms } from './seller-referral';

type Terms = Pick<SellerReferralTerms, 'goalMinor' | 'referrer' | 'shop' | 'shopRateStart'>;
const NOTHING = { rate: null, amount: null };
const TERMS: Terms = {
  goalMinor: 100_000n,
  referrer: { rate: { rateBps: 1000, months: 3, capMinor: 7_500n }, amount: null },
  shop: { rate: { rateBps: 1000, months: 3, capMinor: 5_000n }, amount: null },
  shopRateStart: 'GOAL',
};
const MARGIN: OrderMargin = {
  exampleOrderMinor: 8_000n,
  paymentFeeBps: 165,
  paymentFeeFixedMinor: 30n,
  includedTaxBps: 0,
};
const cost = (over: Partial<Terms> = {}, margin: OrderMargin | null = MARGIN, bps = 1500) =>
  shopReferralCost({ ...TERMS, ...over }, bps, margin);

describe('the cost check of the shop referral terms', () => {
  it('adds the most each part can cost, next to what the goal leaves', () => {
    // 15% of 1,000.00 is 150.00; 13 card payments of 80.00 cost 16.50 and 3.90.
    expect(cost()).toEqual({
      lines: [
        { part: 'REFERRER_RATE', mostMinor: 7_500n },
        { part: 'SHOP_RATE', mostMinor: 5_000n },
      ],
      totalMinor: 12_500n,
      leftMinor: 12_960n,
      findings: [],
    });
  });

  it('takes the tax out of the prices first, but not out of what the card fee is on', () => {
    // 1,000.00 with 10% tax in it is 909.09 of sales; 15% of that is 136.36.
    expect(cost({}, { ...MARGIN, includedTaxBps: 1000 })).toMatchObject({
      leftMinor: 13_636n - 2_040n,
      findings: ['MORE_THAN_LEFT'],
    });
  });

  it('counts the amounts too, and warns when it is more than is left', () => {
    const amount = { amountMinor: 231n, months: 12 };
    const shop = { ...TERMS.shop, amount };
    const even = { ...TERMS.shop, amount: { ...amount, amountMinor: 460n } };
    expect(cost({ shop: even })).toMatchObject({ totalMinor: 12_960n, findings: [] });
    expect(cost({ shop, referrer: { ...TERMS.referrer, amount } })).toMatchObject({
      totalMinor: 12_962n,
      findings: ['MORE_THAN_LEFT'],
    });
  });

  it('cannot name a total without a limit', () => {
    const referrer = { rate: { rateBps: 0, months: 3, capMinor: null }, amount: null };
    expect(cost({ referrer })).toMatchObject({
      lines: [{ part: 'REFERRER_RATE', mostMinor: null }, { part: 'SHOP_RATE' }],
      totalMinor: null,
      findings: ['NO_LIMIT'],
    });
  });

  it('says when a rate gives nothing, when nobody gets anything, and when it costs before the goal', () => {
    const normal = { rate: { rateBps: 1500, months: 3, capMinor: null }, amount: null };
    expect(cost({ referrer: normal, shop: NOTHING, shopRateStart: 'APPROVAL' })).toMatchObject({
      lines: [],
      totalMinor: 0n,
      findings: ['NO_REWARD', 'RATE_NOT_LOWER'],
    });
    expect(cost({ shopRateStart: 'APPROVAL' }).findings).toEqual(['BEFORE_GOAL']);
  });

  it('says nothing of what is left when the Market does not, and can go below zero', () => {
    expect(cost({}, null)).toMatchObject({ leftMinor: null, findings: [] });
    expect(cost({ goalMinor: 1n }, MARGIN).leftMinor).toBe(-30n);
  });
});
