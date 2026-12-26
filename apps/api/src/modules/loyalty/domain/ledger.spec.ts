import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  closeAccount,
  endPoints,
  giveOrderPoints,
  settleOrderPoints,
  type PartFacts,
  type PointsAccount,
} from './ledger';
import type { OrderPoints } from './order-points';

const T0 = Temporal.Instant.from('2027-03-01T09:00:00Z');
const LATER = { checkAt: T0.add({ hours: 24 }) };
const empty: PointsAccount = {
  accountId: 'account' as Id<'Account'>,
  pending: 0n,
  available: 0n,
  lastSeq: 0n,
  closedAt: null,
  activeAt: T0,
  endsAt: null,
  ended: null,
};
const part = (sellerOrderId: string, given: bigint, goods = 8000n): OrderPoints => ({
  sellerOrderId: sellerOrderId as Id<'SellerOrder'>,
  orderId: 'order' as Id<'Order'>,
  accountId: empty.accountId,
  currency: 'AUD',
  goods,
  given,
  reversed: 0n,
  programVersion: 3,
  plan: { id: 'plan' as Id<'MembershipPlan'>, key: 'gold' },
  rate: 200,
  state: 'WAITING',
  checkAt: T0,
  placedAt: T0,
  shop: null,
  settledAt: null,
});
const facts = (over: Partial<PartFacts> = {}): PartFacts => ({
  refundedGoods: 0n,
  disputeLost: false,
  final: LATER,
  ...over,
});
const given = (n: bigint) => giveOrderPoints(empty, [part('a', n)]).account;

describe('the points ledger', () => {
  it('puts the points of an order in as pending, with version and plan on every row', () => {
    const { account, entries } = giveOrderPoints(empty, [part('a', 100n), part('b', 60n)]);
    expect(account).toMatchObject({ pending: 160n, available: 0n, lastSeq: 2n });
    expect(entries).toMatchObject([
      { seq: 1n, kind: 'PENDING', pendingDelta: 100n, pendingAfter: 100n, sourceStep: 0n },
      { seq: 2n, kind: 'PENDING', pendingDelta: 60n, pendingAfter: 160n, sourceStep: 0n },
    ]);
    expect(entries[1]?.purchase).toEqual({
      orderId: 'order',
      sellerOrderId: 'b',
      programVersion: 3,
      plan: { id: 'plan', key: 'gold' },
      rate: 200,
    });
  });

  it('waits, takes the refunded share back, and makes the rest final once', () => {
    let {
      account,
      part: own,
      entries,
    } = settleOrderPoints(given(160n), part('a', 160n), facts(), T0);
    expect(entries).toEqual([]);
    expect(own.checkAt).toEqual(LATER.checkAt);

    ({
      account,
      part: own,
      entries,
    } = settleOrderPoints(account, own, facts({ refundedGoods: 2000n, final: true }), T0));
    expect(entries).toMatchObject([
      { kind: 'REVERSAL', pendingDelta: -40n, availableDelta: 0n, sourceStep: 40n },
      { kind: 'FINAL', pendingDelta: -120n, availableDelta: 120n, sourceStep: 0n },
    ]);
    expect(own).toMatchObject({ state: 'FINAL', reversed: 40n, checkAt: null, settledAt: T0 });
    expect(account).toMatchObject({ pending: 0n, available: 120n, lastSeq: 3n });

    const again = settleOrderPoints(account, own, facts({ refundedGoods: 2000n, final: true }), T0);
    expect(again.entries).toEqual([]);
    expect(again.part).toEqual(own);
  });

  it('ends at exactly zero after a full refund, in whatever steps', () => {
    let account = given(161n);
    let own = part('a', 161n);
    let taken = 0n;
    for (const refundedGoods of [1n, 2667n, 2000n, 5334n, 8000n, 8000n]) {
      const next = settleOrderPoints(account, own, facts({ refundedGoods }), T0);
      for (const entry of next.entries) taken -= entry.pendingDelta;
      ({ account, part: own } = next);
    }
    expect(taken).toBe(161n);
    expect(own).toMatchObject({ state: 'ENDED', reversed: 161n, checkAt: null });
    expect(account).toMatchObject({ pending: 0n, available: 0n });
    expect(settleOrderPoints(account, own, facts({ final: true }), T0).entries).toEqual([]);
  });

  it('goes below zero only by a refund after the points were used, and new points fill it', () => {
    const final = settleOrderPoints(given(160n), part('a', 160n), facts({ final: true }), T0);
    // 160 usable, 150 of them used elsewhere.
    const used = { ...final.account, available: 10n };
    const back = settleOrderPoints(used, final.part, facts({ refundedGoods: 8000n }), T0);
    expect(back.entries).toMatchObject([{ kind: 'REVERSAL', availableDelta: -160n }]);
    expect(back.account.available).toBe(-150n);
    expect(back.part).toMatchObject({ state: 'FINAL', reversed: 160n });

    const next = giveOrderPoints(back.account, [part('b', 200n)]);
    const filled = settleOrderPoints(next.account, part('b', 200n), facts({ final: true }), T0);
    expect(filled.account.available).toBe(50n);
  });

  it('takes everything for a lost dispute and never gives it back', () => {
    const lost = settleOrderPoints(given(160n), part('a', 160n), facts({ disputeLost: true }), T0);
    expect(lost.part.state).toBe('ENDED');
    const final = settleOrderPoints(given(160n), part('a', 160n), facts({ final: true }), T0);
    const after = settleOrderPoints(final.account, final.part, facts({ disputeLost: true }), T0);
    expect(after.account.available).toBe(0n);
    expect(settleOrderPoints(after.account, after.part, facts(), T0).entries).toEqual([]);
  });

  it('closes the account of an erased buyer: usable and pending points end, a shortage stays', () => {
    const { account, entries } = closeAccount({ ...given(60n), available: 40n }, T0);
    expect(entries).toMatchObject([
      { kind: 'EXPIRY', pendingDelta: -60n, availableDelta: -40n, sourceStep: 2n, purchase: null },
    ]);
    expect(account).toMatchObject({ pending: 0n, available: 0n, closedAt: T0 });
    expect(closeAccount(account, T0)).toEqual({ account, entries: [] });

    const short = closeAccount({ ...given(60n), available: -5n }, T0);
    expect(short.entries).toMatchObject([{ pendingDelta: -60n, availableDelta: 0n }]);
    expect(short.account).toMatchObject({ pending: 0n, available: -5n });
    expect(closeAccount(empty, T0).entries).toEqual([]);
  });

  it('writes nothing on a closed account', () => {
    const closed = closeAccount(given(60n), T0).account;
    expect(
      settleOrderPoints(closed, part('a', 60n), facts({ refundedGoods: 1n }), T0).entries,
    ).toEqual([]);
    expect(() => giveOrderPoints(closed, [part('b', 1n)])).toThrow('closed');
  });
});

describe('a refund after unused points ended', () => {
  const later = T0.add({ hours: 24 * 400 });
  const gave = giveOrderPoints(empty, [part('a', 100n)]).account;
  const settled = settleOrderPoints(gave, part('a', 100n), facts({ final: true }), T0);
  const refund = (account: PointsAccount, refundedGoods: bigint, of = settled.part) =>
    settleOrderPoints(account, of, facts({ refundedGoods, final: true }), later);
  const deltas = ({ entries }: { entries: readonly { kind: string; availableDelta: bigint }[] }) =>
    entries.map(({ kind, availableDelta }) => [kind, availableDelta]);

  it('takes nothing a second time, share by share', () => {
    const ended = endPoints(settled.account, later).account;
    const half = refund(ended, 4000n);
    expect(deltas(half)).toEqual([
      ['REVERSAL', -50n],
      ['EXPIRY', 50n],
    ]);
    expect(half.account).toMatchObject({ available: 0n, ended: { points: 50n } });
    const all = refund(half.account, 8000n, half.part);
    expect(all.account).toMatchObject({ available: 0n, ended: { points: 0n } });
  });

  it('still takes what was used, and all of points given after the end', () => {
    const used = { ...settled.account, available: 30n };
    expect(refund(endPoints(used, later).account, 8000n).account.available).toBe(-70n);
    const old = { ...settled.account, ended: { points: 500n, at: T0.subtract({ hours: 1 }) } };
    expect(deltas(refund(old, 8000n))).toEqual([['REVERSAL', -100n]]);
  });
});
