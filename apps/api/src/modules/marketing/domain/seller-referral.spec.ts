import { Temporal } from '@mondapac/shared-kernel';
import {
  REFERRAL_CODE_ALPHABET,
  REFERRAL_STATUSES,
  daysAfter,
  freeSlotOf,
  canReject,
  grantsOf,
  verdictBeforeGiving,
  normalizeReferralCode,
  progressOf,
  readTerms,
  verdictOf,
  type ReferralFacts,
  type SellerReferral,
  type SellerReferralTerms,
} from './seller-referral';

const NOTHING = { rate: null, amount: null };
const TERMS = {
  open: true,
  goalMinor: '100000',
  goalDays: 90,
  yearlyLimit: 10,
  referrer: { rate: null, amount: { amountMinor: '5000', months: 12 } },
  shop: { rate: { rateBps: 500, months: 3, capMinor: null }, amount: null },
  shopRateStart: 'APPROVAL',
};
const issuesOf = (over: object, maxRateBps = 1000) => {
  const read = readTerms({ ...TERMS, ...over }, maxRateBps);
  return 'issues' in read ? read.issues.map(({ path, code }) => `${path}:${code}`) : [];
};

describe('the terms of the shop referral', () => {
  it('reads both reward models, either of them, or neither', () => {
    expect(readTerms(TERMS, 1000)).toEqual({
      terms: {
        ...TERMS,
        goalMinor: 100000n,
        referrer: { rate: null, amount: { amountMinor: 5000n, months: 12 } },
      },
    });
    expect(issuesOf({ referrer: NOTHING, shop: NOTHING, shopRateStart: 'GOAL' })).toEqual([]);
    const both = {
      rate: { rateBps: 0, months: 24, capMinor: '1' },
      amount: { amountMinor: '1', months: 1 },
    };
    expect(issuesOf({ referrer: both, shop: both })).toEqual([]);
  });

  it('keeps a rate within the commission rate of the Market', () => {
    const rate = (rateBps: number) => ({
      shop: { rate: { rateBps, months: 3, capMinor: null }, amount: null },
    });
    expect(issuesOf(rate(1000))).toEqual([]);
    expect(issuesOf(rate(1001))).toEqual(['shop.rate.rateBps:range']);
    expect(issuesOf(rate(-1))).toEqual(['shop.rate.rateBps:range']);
    expect(issuesOf(rate(1.5))).toEqual(['shop.rate.rateBps:type']);
  });

  it('names every field that is wrong, missing or not known', () => {
    expect(readTerms(null, 1000)).toEqual({
      issues: expect.arrayContaining([
        { path: 'open', code: 'type' },
        { path: 'goalMinor', code: 'type' },
        { path: 'referrer', code: 'type' },
        { path: 'shopRateStart', code: 'value' },
      ]) as unknown,
    });
    for (const goalMinor of ['0', '100000000001']) {
      expect(issuesOf({ goalMinor })).toEqual(['goalMinor:range']);
    }
    for (const goalMinor of [100, '-1', '1.5', '', ' 1']) {
      expect(issuesOf({ goalMinor })).toEqual(['goalMinor:type']);
    }
    expect(issuesOf({ goalDays: 6, yearlyLimit: 0 })).toEqual([
      'goalDays:range',
      'yearlyLimit:range',
    ]);
    expect(issuesOf({ referrer: null })).toEqual(['referrer:type']);
    expect(issuesOf({ referrer: { ...NOTHING, gift: 1 } })).toEqual(['referrer:unknown-field']);
    expect(issuesOf({ referrer: { rate: null } })).toEqual(['referrer.amount:type']);
    expect(issuesOf({ shop: NOTHING })).toEqual(['shopRateStart:needs-rate']);
    expect(issuesOf({ shopRateStart: 'NOW' })).toEqual(['shopRateStart:value']);
  });
});

describe('an invite code', () => {
  it('reads what a person types, and only the closed alphabet', () => {
    expect(normalizeReferralCode(' 7k3m-9qrs-tvwx ')).toBe('7K3M9QRSTVWX');
    expect(normalizeReferralCode('oil000000000')).toBe('011000000000');
    for (const raw of [
      '',
      '7K3M9QRSTVW',
      '7K3M9QRSTVWXY',
      'U00000000000',
      12,
      null,
      'A'.repeat(41),
    ]) {
      expect(normalizeReferralCode(raw)).toBeNull();
    }
    expect(new Set(REFERRAL_CODE_ALPHABET).size).toBe(32);
  });
});

describe('one referral', () => {
  const FACTS: ReferralFacts = {
    business: 'different',
    bankAccount: 'different',
    bankAccountChanged: false,
    owner: 'different',
    shopSells: true,
    referrerSells: true,
  };

  it('is earned by two shops that are known to be different and that sell', () => {
    expect(verdictOf(FACTS, [])).toEqual({ status: 'REACHED' });
  });

  it('is refused for one business or one bank account, whatever else is unknown', () => {
    expect(verdictOf({ ...FACTS, business: 'same', bankAccount: 'unknown' }, [])).toEqual({
      status: 'REJECTED',
      rejectReason: 'SAME_BUSINESS',
    });
    expect(
      verdictOf({ ...FACTS, business: 'unknown', bankAccount: 'same' }, ['OWNER_UNKNOWN']),
    ).toEqual({
      status: 'REJECTED',
      rejectReason: 'SAME_BANK_ACCOUNT',
    });
  });

  it('waits for a person when something cannot be compared or a shop does not sell', () => {
    expect(
      verdictOf(
        {
          business: 'unknown',
          bankAccount: 'unknown',
          bankAccountChanged: true,
          owner: 'unknown',
          shopSells: false,
          referrerSells: false,
        },
        [],
      ),
    ).toEqual({
      status: 'HELD',
      holdReasons: [
        'BUSINESS_UNKNOWN',
        'BANK_ACCOUNT_UNKNOWN',
        'BANK_ACCOUNT_CHANGED',
        'OWNER_UNKNOWN',
        'SHOP_NOT_SELLING',
        'REFERRER_NOT_SELLING',
      ],
      identityHolds: [
        'BUSINESS_UNKNOWN',
        'BANK_ACCOUNT_UNKNOWN',
        'BANK_ACCOUNT_CHANGED',
        'OWNER_UNKNOWN',
      ],
    });
    expect(verdictOf({ ...FACTS, owner: 'same' }, [])).toMatchObject({
      holdReasons: ['OWNER_MAYBE_SAME'],
    });
  });

  it('keeps a doubt that waits for an admin, also when a later comparison finds nothing', () => {
    expect(verdictOf(FACTS, ['BANK_ACCOUNT_UNKNOWN'])).toEqual({
      status: 'HELD',
      holdReasons: ['BANK_ACCOUNT_UNKNOWN'],
      identityHolds: ['BANK_ACCOUNT_UNKNOWN'],
    });
    // A shop that sells again needs nobody.
    expect(verdictOf({ ...FACTS, shopSells: false }, [])).toEqual({
      status: 'HELD',
      holdReasons: ['SHOP_NOT_SELLING'],
      identityHolds: [],
    });
  });

  it('tells the inviting shop the same for one on its way and one an admin looks at', () => {
    const ends = Temporal.Instant.from('2027-01-10T00:00:00Z');
    const wayAt = (now: Temporal.Instant) =>
      REFERRAL_STATUSES.map((status) => [
        status,
        progressOf(
          { status, rewardState: 'NONE', goalEndsAt: status === 'JOINED' ? null : ends },
          now,
        ),
      ]);
    expect(wayAt(ends.subtract({ milliseconds: 1 }))).toEqual([
      ['JOINED', 'waiting'],
      ['RUNNING', 'on-the-way'],
      ['HELD', 'on-the-way'],
      ['REACHED', 'on-the-way'],
      ['EXPIRED', 'ended'],
      ['REJECTED', 'ended'],
    ]);
    // Once the time is over, the last count and a person's look are one word: waiting.
    expect(wayAt(ends)).toEqual([
      ['JOINED', 'waiting'],
      ['RUNNING', 'waiting'],
      ['HELD', 'waiting'],
      ['REACHED', 'waiting'],
      ['EXPIRED', 'ended'],
      ['REJECTED', 'ended'],
    ]);
    expect(progressOf({ status: 'REACHED', rewardState: 'GIVEN', goalEndsAt: ends }, ends)).toBe(
      'reached',
    );
    expect(REFERRAL_STATUSES.filter((status) => !canReject(status))).toEqual(['REJECTED']);
  });

  it('asks again only what an admin has not approved, and any later change of a bank account', () => {
    const doubts: ReferralFacts = { ...FACTS, owner: 'same', bankAccountChanged: true };
    expect(verdictBeforeGiving(FACTS, [])).toEqual({ status: 'REACHED' });
    expect(verdictBeforeGiving({ ...FACTS, owner: 'same' }, ['OWNER_MAYBE_SAME'])).toEqual({
      status: 'REACHED',
    });
    expect(verdictBeforeGiving(doubts, ['OWNER_MAYBE_SAME', 'BANK_ACCOUNT_CHANGED'])).toEqual({
      status: 'HELD',
      holdReasons: ['BANK_ACCOUNT_CHANGED', 'OWNER_MAYBE_SAME'],
      identityHolds: ['BANK_ACCOUNT_CHANGED', 'OWNER_MAYBE_SAME'],
    });
    expect(
      verdictBeforeGiving({ ...FACTS, bankAccount: 'same' }, ['BANK_ACCOUNT_UNKNOWN']),
    ).toEqual({ status: 'REJECTED', rejectReason: 'SAME_BANK_ACCOUNT' });
  });

  it('gives each side its own parts, and the inviting shop none over its yearly limit', () => {
    const rate = { rateBps: 500, months: 3, capMinor: null };
    const amount = { amountMinor: 5000n, months: 12 };
    const terms = { referrer: { rate, amount }, shop: { rate, amount } } as SellerReferralTerms;
    const shops = { sellerId: 'new', referringSellerId: 'old' };
    const parts = (referrerReward: object | null) =>
      grantsOf({ ...shops, referrerReward } as unknown as SellerReferral, terms);
    expect(parts({ year: 2026, slot: 1 })).toEqual([
      { part: 'REFERRER_RATE', sellerId: 'old', ...rate },
      { part: 'REFERRER_AMOUNT', sellerId: 'old', ...amount },
      { part: 'SHOP_RATE', sellerId: 'new', ...rate },
      { part: 'SHOP_AMOUNT', sellerId: 'new', ...amount },
    ]);
    expect(parts(null).map(({ part }) => part)).toEqual(['SHOP_RATE', 'SHOP_AMOUNT']);
  });

  it('takes the lowest free place, and none past the limit of its own terms', () => {
    expect(freeSlotOf([], 2)).toBe(1);
    expect(freeSlotOf([2, 1, 4], 5)).toBe(3);
    expect(freeSlotOf([1, 2], 2)).toBeNull();
    // Five were rewarded, one was closed, and the newer terms allow two.
    expect(freeSlotOf([2, 3, 4, 5], 2)).toBeNull();
  });

  it('counts calendar days in the Market’s zone, also over a change of the clock', () => {
    const from = Temporal.Instant.from('2026-10-03T00:00:00Z');
    expect(daysAfter(from, 7, 'Australia/Brisbane').toString()).toBe('2026-10-10T00:00:00Z');
    expect(daysAfter(from, 7, 'Australia/Sydney').toString()).toBe('2026-10-09T23:00:00Z');
  });
});
