import { couponUseOf } from './coupons';

const codes = (uses: number, amount: bigint, publicUses = 0) => ({
  uses,
  publicUses,
  amount,
  platformShare: amount,
  sellerShare: 0n,
});
const base = {
  current: codes(92, 115_000n, 28),
  previous: codes(76, 90_000n),
  counts: { endedUnused: 38, now: { ready: 410, endingSoon: 52 } },
  apology: { uses: 6, amount: 9_500n },
  refundsCounted: true,
};

describe('couponUseOf', () => {
  it('puts the uses, their change, the cost and the counts together', () => {
    expect(couponUseOf(base)).toEqual({
      status: 'available',
      uses: 92,
      publicUses: 28,
      previousUses: 76,
      change: { value: 2105, direction: 'up', state: 'ok' },
      amount: 115_000n,
      endedUnused: 38,
      apology: { uses: 6, amount: 9_500n },
      now: { ready: 410, endingSoon: 52 },
      refundsCounted: true,
    });
  });

  it('holds the money of 1 to 4 uses back, each sum alone; none at all is zero', () => {
    expect(couponUseOf({ ...base, apology: { uses: 4, amount: 9n } })).toMatchObject({
      amount: 115_000n,
      apology: { uses: 4, amount: null },
    });
    // 92 less 88: the money of the other four could be worked out.
    expect(couponUseOf({ ...base, apology: { uses: 88, amount: 9n } })).toMatchObject({
      apology: { uses: 88, amount: null },
    });
    expect(couponUseOf({ ...base, current: codes(4, 9n) })).toMatchObject({
      uses: 4,
      amount: null,
    });
    expect(couponUseOf({ ...base, current: codes(5, 9n) })).toMatchObject({ amount: 9n });
    expect(couponUseOf({ ...base, current: codes(0, 0n) })).toMatchObject({ uses: 0, amount: 0n });
  });

  it('has no change against fewer than five uses before', () => {
    expect(couponUseOf({ ...base, previous: codes(4, 1n) })).toMatchObject({
      change: { state: 'na' },
    });
  });

  it('is off only when coupons are off and nothing of them is left to tell', () => {
    const off = { ...base, current: codes(0, 0n), counts: { endedUnused: 0, now: null } };
    expect(couponUseOf(off)).toEqual({ status: 'off' });
    // Past uses and past ends still show (C8), without a figure of now.
    expect(couponUseOf({ ...off, current: codes(9, 90n) })).toMatchObject({ uses: 9, now: null });
    expect(couponUseOf({ ...off, counts: { endedUnused: 1, now: null } })).toMatchObject({
      endedUnused: 1,
    });
    expect(
      couponUseOf({ ...off, counts: { endedUnused: 0, now: { ready: 0, endingSoon: 0 } } }).status,
    ).toBe('available');
  });

  it('says nothing about apologies to a viewer who may not see coupons', () => {
    expect(couponUseOf({ ...base, apology: null })).toMatchObject({ apology: null });
  });
});
