import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  applyRewards,
  heldParts,
  monthsAfter,
  overLimit,
  returnedParts,
  rewardByLine,
  usableRewards,
  type CommissionReward,
  type HeldPart,
  type RewardEntry,
  type RewardLine,
  type UsableReward,
} from './commission-reward';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const NOW = Temporal.Instant.from('2026-12-25T10:00:00Z');
const at = (days: number) => NOW.add({ hours: 24 * days });

const usable = (n: number, over: Partial<UsableReward>): UsableReward => ({
  id: id(n),
  kind: 'AMOUNT',
  rateBps: null,
  remainingMinor: 1000n,
  endsAt: at(30),
  ...over,
});
const rate = (n: number, rateBps: number, remainingMinor: bigint | null) =>
  usable(n, { kind: 'RATE', rateBps, remainingMinor });
/** A line of `base` with its commission at 15 %. */
const line = (key: string, base: bigint, commission = (base * 15n) / 100n): RewardLine => ({
  key,
  base,
  commission,
});
const sums = (lines: readonly RewardLine[], rewards: readonly UsableReward[]) =>
  Object.fromEntries(rewardByLine(applyRewards(lines, rewards)));

describe('applyRewards', () => {
  it('takes the difference to the lower rate, and nothing when the line is already as low', () => {
    expect(sums([line('a', 10_000n)], [rate(1, 1000, null)])).toEqual({ a: 500n });
    // The exclusive customer's rate of 7.5 % is lower than the reward's 10 %: rates never add up.
    expect(sums([line('a', 10_000n, 750n)], [rate(1, 1000, null)])).toEqual({});
    expect(sums([line('a', 10_000n, 1000n)], [rate(1, 1000, null)])).toEqual({});
  });

  it('stops a lower rate at its limit, in the middle of a line', () => {
    const lines = [line('a', 10_000n), line('b', 10_000n), line('c', 10_000n)];
    expect(sums(lines, [rate(1, 1000, 700n)])).toEqual({ a: 500n, b: 200n });
  });

  it('takes an amount off the commission line by line, never below zero', () => {
    expect(sums([line('a', 10_000n)], [usable(1, { remainingMinor: 7500n })])).toEqual({
      a: 1500n,
    });
    const lines = [line('a', 1000n), line('b', 10_000n)];
    expect(sums(lines, [usable(1, { remainingMinor: 400n })])).toEqual({ a: 150n, b: 250n });
    expect(sums([line('free', 0n, 0n)], [usable(1, {})])).toEqual({});
  });

  it('counts the lower rate first and then the amounts from what is left', () => {
    const parts = applyRewards(
      [line('a', 10_000n)],
      [rate(1, 1000, 5000n), usable(2, { remainingMinor: 300n }), usable(3, {})],
    );
    expect(parts.map((part) => part.amount)).toEqual([500n, 300n, 700n]);
    expect(rewardByLine(parts).get('a')).toBe(1500n);
  });

  it('takes no more off a line than the caller allows', () => {
    const lines = [{ ...line('a', 10_000n), max: 600n }];
    expect(
      applyRewards(lines, [rate(1, 1000, null), usable(2, {})]).map((part) => part.amount),
    ).toEqual([500n, 100n]);
    expect(applyRewards([{ ...line('a', 10_000n), max: 0n }], [usable(2, {})])).toEqual([]);
  });
});

describe('usableRewards', () => {
  const reward = (n: number, over: Partial<CommissionReward>): CommissionReward => ({
    id: id(n),
    sellerId: id(0x51),
    sourceKind: 'SELLER_REFERRAL',
    sourceId: id(0x90),
    sourcePart: 'REFERRER_AMOUNT',
    kind: 'AMOUNT',
    rateBps: null,
    capMinor: 1000n,
    currency: 'AUD',
    startsAt: at(-1),
    endsAt: at(30),
    takenMinor: 0n,
    grantedAt: at(-1),
    cancelledAt: null,
    ...over,
  });

  it('leaves out what has not started, has ended, is used up or was cancelled', () => {
    const rewards = [
      reward(1, { startsAt: at(1) }),
      reward(2, { endsAt: NOW }),
      reward(3, { takenMinor: 1000n }),
      reward(4, { cancelledAt: at(-1) }),
      reward(5, { startsAt: NOW, takenMinor: 400n }),
    ];
    expect(usableRewards(rewards, NOW)).toEqual([
      expect.objectContaining({ id: id(5), remainingMinor: 600n }),
    ]);
  });

  it('puts the lower rate first, then the amount that ends first', () => {
    const rewards = [
      reward(1, { endsAt: at(60) }),
      reward(2, { endsAt: at(10) }),
      reward(3, { kind: 'RATE', rateBps: 1000, capMinor: null, takenMinor: 99n, endsAt: at(90) }),
    ];
    expect(usableRewards(rewards, NOW).map((one) => [one.id, one.remainingMinor])).toEqual([
      [id(3), null],
      [id(2), 1000n],
      [id(1), 1000n],
    ]);
  });

  it('adds calendar months', () => {
    const from = Temporal.Instant.from('2026-11-30T10:00:00Z');
    expect(monthsAfter(from, 3).toString()).toBe('2027-02-28T10:00:00Z');
  });
});

describe('what an order holds', () => {
  const LINE = id<'OrderLine'>(0x301);
  const part = (n: number, amount: bigint): HeldPart => ({
    rewardId: id(n),
    orderLineId: LINE,
    position: n,
    amount,
  });
  const entry = (n: number, kind: RewardEntry['kind'], amount: bigint): RewardEntry => ({
    id: id(0x900 + n),
    rewardId: id(n),
    sellerId: id(0x51),
    sellerOrderId: id(0x201),
    orderLineId: LINE,
    kind,
    amount,
    position: n,
    refundId: null,
    recordedAt: NOW,
  });

  it('keeps the holds less their releases, in the order they were used', () => {
    expect(
      heldParts([
        entry(2, 'HOLD', 300n),
        entry(1, 'HOLD', 500n),
        entry(3, 'HOLD', 40n),
        entry(2, 'RELEASE', 100n),
        entry(3, 'RELEASE', 40n),
      ]),
    ).toEqual([part(1, 500n), part(2, 200n)]);
  });

  it('gives back what is over a limit, the last used first', () => {
    const parts = [part(1, 500n), part(2, 200n)];
    expect(overLimit(parts, 700n)).toEqual([]);
    expect(overLimit(parts, 450n)).toEqual([part(1, 50n), part(2, 200n)]);
  });

  it('returns exactly what was used over any row of partial refunds, in any order', () => {
    const parts = [part(1, 101n), part(2, 52n)];
    const refunds = [
      [0, 1],
      [1, 3],
      [4, 1],
      [5, 2],
    ] as const;
    for (const order of [refunds, [...refunds].reverse()]) {
      const back = new Map<string, bigint>();
      for (const [before, units] of order) {
        for (const one of returnedParts(parts, before, units, 7)) {
          back.set(one.rewardId, (back.get(one.rewardId) ?? 0n) + one.amount);
        }
      }
      expect([back.get(id(1)), back.get(id(2))]).toEqual([101n, 52n]);
    }
    // The first unit comes from the reward used last.
    expect(returnedParts(parts, 0, 1, 7)).toEqual([part(2, 22n)]);
  });
});
