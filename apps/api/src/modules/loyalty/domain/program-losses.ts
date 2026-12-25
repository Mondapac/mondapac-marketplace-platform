import type { Id } from '@mondapac/shared-kernel';
import { rateFor, type ProgramPromise } from './program-terms';
import type { Reward, RewardDraft } from './rewards';

// What a new version takes away from buyers against the one in force (marketing plan R20). Any loss
// at all means the notice time, whatever else gets better.

export type RewardLoss = 'REMOVED' | 'DEARER' | 'WORSE';

export type ProgramLoss =
  | {
      readonly kind: 'RATE';
      /** Null: buyers without a plan, or on one without a rate of its own. */
      readonly planId: string | null;
      /** From this order amount on, up to the next range. */
      readonly fromMinor: bigint;
      readonly before: number;
      readonly after: number;
    }
  | {
      readonly kind: 'REWARD';
      readonly rewardId: Id<'LoyaltyReward'>;
      readonly change: RewardLoss;
    }
  | { readonly kind: 'LIFE'; readonly before: number; readonly after: number };

/** Null is no limit at all. */
const tighter = (before: number | null, after: number | null) =>
  after !== null && (before === null || after < before);

function worseBenefit(before: Reward, after: RewardDraft): boolean {
  if (tighter(before.perMonth, after.perMonth) || tighter(before.perYear, after.perYear)) {
    return true;
  }
  const [was, is] = [before.benefit, after.benefit];
  if (was.kind === 'COUPON' && is.kind === 'COUPON') {
    return (
      is.amountMinor < was.amountMinor || is.minSpendMinor > was.minSpendMinor || is.days < was.days
    );
  }
  if (was.kind === 'FREE_DELIVERY' && is.kind === 'FREE_DELIVERY') {
    return is.minSpendMinor > was.minSpendMinor || is.days < was.days;
  }
  if (was.kind === 'STORE_CREDIT' && is.kind === 'STORE_CREDIT') {
    return is.amountMinor < was.amountMinor;
  }
  if (was.kind === 'PLAN' && is.kind === 'PLAN') {
    return (
      is.planId !== was.planId ||
      is.months < was.months ||
      // "As the plan has it" cannot be compared with a number: a change between the two is a loss.
      (is.freeDeliveriesPerMonth !== was.freeDeliveriesPerMonth &&
        (is.freeDeliveriesPerMonth === null ||
          was.freeDeliveriesPerMonth === null ||
          is.freeDeliveriesPerMonth < was.freeDeliveriesPerMonth))
    );
  }
  return true;
}

function rateLosses(before: ProgramPromise, after: ProgramPromise<unknown>): ProgramLoss[] {
  const rows = [...before.rows, ...after.rows].filter(({ on }) => on);
  // Rates only change where a range begins, so these amounts stand for every order.
  const amounts = [...new Set(rows.map(({ fromMinor }) => fromMinor))].sort((a, b) =>
    a < b ? -1 : 1,
  );
  const plans = [null, ...new Set(rows.flatMap((row) => [...row.plans.keys()]))];
  return plans.flatMap((planId) =>
    amounts.flatMap((fromMinor): ProgramLoss[] => {
      const [was, is] = [rateFor(before, fromMinor, planId), rateFor(after, fromMinor, planId)];
      return is < was ? [{ kind: 'RATE', planId, fromMinor, before: was, after: is }] : [];
    }),
  );
}

export function lossesOf(
  before: ProgramPromise,
  after: ProgramPromise<RewardDraft>,
): readonly ProgramLoss[] {
  const rewards = before.rewards
    .filter(({ on }) => on)
    .flatMap((was): ProgramLoss[] => {
      const is = after.rewards.find(({ id }) => id === was.id);
      const changes: RewardLoss[] =
        is === undefined || !is.on
          ? ['REMOVED']
          : [
              ...(is.points > was.points ? (['DEARER'] as const) : []),
              ...(worseBenefit(was, is) ? (['WORSE'] as const) : []),
            ];
      return changes.map((change) => ({ kind: 'REWARD', rewardId: was.id, change }));
    });
  const life: ProgramLoss[] =
    after.expiryMonths < before.expiryMonths
      ? [{ kind: 'LIFE', before: before.expiryMonths, after: after.expiryMonths }]
      : [];
  return [...rateLosses(before, after), ...rewards, ...life];
}
