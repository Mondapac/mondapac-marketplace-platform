import type { Id } from '@mondapac/shared-kernel';
import { noticeChanges } from './change-notice';
import type { ProgramPromise, RateRow } from './program-terms';
import type { Reward } from './rewards';

// What the mail about a change says: every loss, and nothing that stays or gets better.

const row = (fromMinor: bigint, base: number, plans: Record<string, number> = {}): RateRow => ({
  fromMinor,
  on: true,
  base,
  plans: new Map(Object.entries(plans)),
});
const reward = (id: string, over: Partial<Reward> = {}): Reward => ({
  id: id as Id<'LoyaltyReward'>,
  on: true,
  points: 500,
  perMonth: null,
  perYear: null,
  benefit: { kind: 'STORE_CREDIT', amountMinor: 500n },
  ...over,
});
const promise = (over: Partial<ProgramPromise> = {}): ProgramPromise => ({
  rows: [row(0n, 100, { silver: 150, gold: 200 })],
  rewards: [reward('credit')],
  expiryMonths: 12,
  activities: null,
  ...over,
});

describe('what a change of the points program takes away', () => {
  it('is nothing when all stays or gets better', () => {
    expect(noticeChanges(promise(), promise())).toEqual([]);
    const better = promise({
      rows: [row(0n, 100, { silver: 150, gold: 225 })],
      rewards: [reward('credit', { points: 400 }), reward('new')],
      expiryMonths: 18,
    });
    expect(noticeChanges(promise(), better)).toEqual([]);
  });

  it('names a lower rate once per plan, and the plans that are not in the common rate', () => {
    const after = promise({ rows: [row(0n, 75, { silver: 150, gold: 175 })] });
    const range = { fromMinor: 0n, belowMinor: null };
    expect(noticeChanges(promise(), after)).toEqual([
      {
        kind: 'RATE',
        planId: null,
        otherPlanIds: ['silver', 'gold'],
        ...range,
        before: 100,
        after: 75,
      },
      { kind: 'RATE', planId: 'gold', otherPlanIds: [], ...range, before: 200, after: 175 },
    ]);
  });

  it('gives each lower range its limits and joins ranges with the same two rates', () => {
    const before = promise({ rows: [row(0n, 100), row(15000n, 200)] });
    const top = noticeChanges(before, promise({ rows: [row(0n, 100)] }));
    expect(top).toMatchObject([{ fromMinor: 15000n, belowMinor: null, before: 200, after: 100 }]);
    const low = noticeChanges(before, promise({ rows: [row(0n, 50), row(15000n, 200)] }));
    expect(low).toMatchObject([{ fromMinor: 0n, belowMinor: 15000n, before: 100, after: 50 }]);
    const middle = [row(0n, 50), row(5000n, 50), row(15000n, 200)];
    expect(noticeChanges(before, promise({ rows: middle }))).toHaveLength(1);
  });

  it('names a removed, a switched-off and a worse reward, and a shorter life', () => {
    const [gone, off, dear] = [reward('gone'), reward('off'), reward('dear')];
    const dearer = { ...dear, points: 600 };
    const changes = noticeChanges(
      promise({ rewards: [gone, off, dear] }),
      promise({ rewards: [{ ...off, on: false }, dearer], expiryMonths: 9 }),
    );
    expect(changes).toEqual([
      { kind: 'REWARD_REMOVED', reward: gone },
      { kind: 'REWARD_REMOVED', reward: off },
      { kind: 'REWARD_WORSE', before: dear, after: dearer },
      { kind: 'LIFE', before: 12, after: 9 },
    ]);
  });
});
