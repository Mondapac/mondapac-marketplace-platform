import { lossesOf } from './program-losses';
import { rateFor, type ProgramPromise } from './program-terms';
import type { Reward } from './rewards';

// What a mail tells buyers about a change that takes something away (marketing plan R20): only what
// gets worse, as facts. The words are the mail's.

export type NoticeChange =
  | {
      readonly kind: 'RATE';
      /** Null: every buyer whose plan is not named by a rate, and buyers without a plan. */
      readonly planId: string | null;
      /** The plans with a rate of their own: they are not part of a line whose `planId` is null. */
      readonly otherPlanIds: readonly string[];
      /** Order amounts from here up to, and without, `belowMinor`; null: no upper end. */
      readonly fromMinor: bigint;
      readonly belowMinor: bigint | null;
      /** Hundredths of a point per major unit. */
      readonly before: number;
      readonly after: number;
    }
  | { readonly kind: 'REWARD_REMOVED'; readonly reward: Reward }
  /** It costs more, or gives less, or both. */
  | { readonly kind: 'REWARD_WORSE'; readonly before: Reward; readonly after: Reward }
  | { readonly kind: 'LIFE'; readonly before: number; readonly after: number };

/** The ranges of order amounts at which a plan earns less, each as wide as the two rates stay the same. */
function rateChanges(before: ProgramPromise, after: ProgramPromise): NoticeChange[] {
  const rows = [...before.rows, ...after.rows].filter(({ on }) => on);
  const starts = [...new Set(rows.map(({ fromMinor }) => fromMinor))].sort((a, b) =>
    a < b ? -1 : 1,
  );
  const named = [...new Set(rows.flatMap((row) => [...row.plans.keys()]))];
  return [null, ...named].flatMap((planId) => {
    const pairs = starts.map((fromMinor) => ({
      fromMinor,
      before: rateFor(before, fromMinor, planId),
      after: rateFor(after, fromMinor, planId),
    }));
    const ranges = pairs.filter((pair, at) => {
      const above = pairs[at - 1];
      return above?.before !== pair.before || above.after !== pair.after;
    });
    return ranges.flatMap((range, at): NoticeChange[] =>
      range.after < range.before
        ? [
            {
              kind: 'RATE',
              planId,
              otherPlanIds: planId === null ? named : [],
              ...range,
              belowMinor: ranges[at + 1]?.fromMinor ?? null,
            },
          ]
        : [],
    );
  });
}

/** What the next version takes away from buyers against the one in force. */
export function noticeChanges(
  before: ProgramPromise,
  after: ProgramPromise,
): readonly NoticeChange[] {
  const losses = lossesOf(before, after);
  const rewards = before.rewards.flatMap((was): NoticeChange[] => {
    const changes = losses.flatMap((loss) =>
      loss.kind === 'REWARD' && loss.rewardId === was.id ? [loss.change] : [],
    );
    const is = after.rewards.find(({ id }) => id === was.id);
    if (changes.length === 0) return [];
    return is === undefined || changes.includes('REMOVED')
      ? [{ kind: 'REWARD_REMOVED', reward: was }]
      : [{ kind: 'REWARD_WORSE', before: was, after: is }];
  });
  return [
    ...rateChanges(before, after),
    ...rewards,
    ...losses.filter((loss) => loss.kind === 'LIFE'),
  ];
}
