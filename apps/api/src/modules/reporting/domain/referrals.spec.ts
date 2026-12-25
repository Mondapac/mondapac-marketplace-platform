import type { RewardTotals } from './discount-cost';
import {
  friendReferralsOf,
  shopReferralsOf,
  type FriendCounts,
  type ShopCounts,
} from './referrals';

// The Referrals card (marketing plan PR 3.10): what is off and has nothing to tell is absent, and a
// few rewards never show what one person or shop got.

const none = { count: 0, amount: 0n };
const friends = (over: Partial<FriendCounts> = {}, counted = true) =>
  friendReferralsOf(
    {
      open: true,
      invites: 124,
      firstOrders: 37,
      held: 2,
      credits: { count: 30, amount: 60_000n },
      coupons: { uses: 7, amount: 14_000n },
      ...over,
    },
    counted,
  );
const quiet = {
  open: false,
  invites: 0,
  firstOrders: 0,
  held: 0,
  credits: none,
  coupons: { uses: 0, amount: 0n },
};

describe('the invites of friends', () => {
  it('gives the share of first orders and both kinds of reward in one sum', () => {
    expect(friends()).toEqual({
      status: 'available',
      invites: 124,
      firstOrders: 37,
      firstOrdersBp: 2984,
      rewards: { count: 37, amount: 74_000n },
      held: 2,
      refundsCounted: true,
    });
  });

  it('has no share below five invites, and holds back the money of 1 to 4 rewards', () => {
    expect(friends({ invites: 4, firstOrders: 1 })).toMatchObject({ firstOrdersBp: null });
    expect(friends({ invites: 5, firstOrders: 0 })).toMatchObject({ firstOrdersBp: 0 });
    const few = { credits: { count: 3, amount: 600n }, coupons: { uses: 1, amount: 200n } };
    expect(friends(few)).toMatchObject({ rewards: { count: 4, amount: null } });
    expect(friends({ ...few, coupons: { uses: 2, amount: 400n } })).toMatchObject({
      rewards: { count: 5, amount: 1_000n },
    });
  });

  it('is off only while nothing is open, past or waiting', () => {
    expect(friends(quiet)).toEqual({ status: 'off' });
    // Open with no rewards yet is a true zero; closed, the row of rewards is absent.
    expect(friends({ ...quiet, open: true })).toMatchObject({ rewards: none, invites: 0 });
    expect(friends({ ...quiet, invites: 6 })).toMatchObject({ invites: 6, rewards: null });
    expect(friends({ ...quiet, held: 1 })).toMatchObject({ held: 1, rewards: null });
    // Promotions off: what is held is not known, and is no reason for a card.
    expect(friends({ ...quiet, held: null })).toEqual({ status: 'off' });
    expect(friends({ ...quiet, held: null, invites: 6 })).toMatchObject({ held: null });
    expect(friends({ ...quiet, credits: { count: 9, amount: 900n } })).toMatchObject({
      rewards: { count: 9, amount: 900n },
    });
  });

  it('says that refunds are not counted yet only when a coupon was used', () => {
    expect(friends({}, false)).toMatchObject({ refundsCounted: false });
    expect(friends({ coupons: { uses: 0, amount: 0n } }, false)).toMatchObject({
      refundsCounted: true,
    });
  });
});

describe('the shops that shops brought', () => {
  const goal = { amount: 100_000n, currency: 'AUD', days: 90 };
  const shops = (over: Partial<ShopCounts> = {}, rewards: Partial<RewardTotals> = {}) =>
    shopReferralsOf(
      { open: true, goal, joined: 7, reached: 3, held: 1, ...over },
      { allowed: true, orders: 9, uses: 12, amount: 34_000n, ...rewards },
    );
  const still = { open: false, joined: 0, reached: 0, held: 0 };
  const noRewards = { allowed: false, uses: 0, amount: 0n };

  it('passes the counts and the goal on with the commission not taken', () => {
    expect(shops()).toEqual({
      status: 'available',
      goal,
      joined: 7,
      reached: 3,
      held: 1,
      rewards: { count: 12, amount: 34_000n },
    });
    const few = { rewards: { count: 6, amount: null } };
    // Six seller orders of four paid orders: the cost card would not show them either.
    expect(shops({}, { orders: 4, uses: 6 })).toMatchObject(few);
  });

  it('is off only while nothing is open, past or waiting', () => {
    expect(shops(still, noRewards)).toEqual({ status: 'off' });
    expect(shops({ ...still, reached: 1 }, noRewards)).toMatchObject({ reached: 1, rewards: null });
    // Lower commission of earlier rewards still costs after the program is closed.
    expect(shops(still, { allowed: false, orders: 7, uses: 8, amount: 900n })).toMatchObject({
      rewards: { count: 8, amount: 900n },
    });
    expect(shops({ open: true }, { uses: 0, amount: 0n })).toMatchObject({ rewards: none });
  });
});
