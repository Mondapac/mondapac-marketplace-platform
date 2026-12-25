import type { Id, Temporal } from '@mondapac/shared-kernel';
import { commissionOn } from './commission';
import { reversedAmount } from './reversal';

// Commission rewards (marketing plan PR 3.6): part of its commission a shop does not pay, because
// it brought another shop or was brought. Two kinds: a lower rate for a time, up to a limit, and an
// amount off the commission. The commission row of the ledger keeps what is really taken and, next
// to it, the part not taken. Never cash, and a line's commission never goes below zero. Pure.

export const REWARD_KINDS = ['RATE', 'AMOUNT'] as const;
export type RewardKind = (typeof REWARD_KINDS)[number];

/** What earned the reward, and which of its parts: one reward per part, however often it is given. */
export const REWARD_SOURCE_KINDS = ['SELLER_REFERRAL'] as const;
export type RewardSourceKind = (typeof REWARD_SOURCE_KINDS)[number];
export const REWARD_SOURCE_PARTS = [
  'REFERRER_RATE',
  'REFERRER_AMOUNT',
  'SHOP_RATE',
  'SHOP_AMOUNT',
] as const;
export type RewardSourcePart = (typeof REWARD_SOURCE_PARTS)[number];

export const REWARD_CLOSE_REASONS = [
  'SAME_BUSINESS',
  'SAME_BANK_ACCOUNT',
  'SAME_OWNER',
  'FRAUD',
  'OTHER_SOURCE',
  'OTHER',
] as const;
export type RewardCloseReason = (typeof REWARD_CLOSE_REASONS)[number];

export interface CommissionReward {
  readonly id: Id<'CommissionReward'>;
  readonly sellerId: Id<'Seller'>;
  readonly sourceKind: RewardSourceKind;
  readonly sourceId: Id;
  readonly sourcePart: RewardSourcePart;
  readonly kind: RewardKind;
  /** `RATE` only. */
  readonly rateBps: number | null;
  /** The most it takes off in all; null only for a `RATE` without a limit. */
  readonly capMinor: bigint | null;
  readonly currency: string;
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant;
  /** Held for orders being paid, and used by paid ones. */
  readonly takenMinor: bigint;
  readonly grantedAt: Temporal.Instant;
  readonly cancelledAt: Temporal.Instant | null;
}

/** A reward an order placed now may use, with what is left of it (null: no limit). */
export interface UsableReward {
  readonly id: Id<'CommissionReward'>;
  readonly kind: RewardKind;
  readonly rateBps: number | null;
  readonly remainingMinor: bigint | null;
  readonly endsAt: Temporal.Instant;
}

/** `months` after an instant, in UTC as the exclusive customer's window. */
export const monthsAfter = (from: Temporal.Instant, months: number): Temporal.Instant =>
  from.toZonedDateTimeISO('UTC').add({ months }).toInstant();

/**
 * The rewards an order placed at `now` may use, in the order they are used: the lower rate first,
 * then the amounts, the one that ends first before the others.
 */
export function usableRewards(
  rewards: readonly CommissionReward[],
  now: Temporal.Instant,
): readonly UsableReward[] {
  const at = now.epochMilliseconds;
  return rewards
    .filter(
      (one) =>
        one.cancelledAt === null &&
        one.startsAt.epochMilliseconds <= at &&
        at < one.endsAt.epochMilliseconds &&
        (one.capMinor === null || one.takenMinor < one.capMinor),
    )
    .map((one) => ({
      id: one.id,
      kind: one.kind,
      rateBps: one.rateBps,
      remainingMinor: one.capMinor === null ? null : one.capMinor - one.takenMinor,
      endsAt: one.endsAt,
    }))
    .sort(
      (a, b) =>
        (a.kind === b.kind ? 0 : a.kind === 'RATE' ? -1 : 1) ||
        a.endsAt.epochMilliseconds - b.endsAt.epochMilliseconds ||
        (a.id < b.id ? -1 : 1),
    );
}

export interface RewardLine {
  readonly key: string;
  /** The line without its tax, and its commission at the rate frozen on it. */
  readonly base: bigint;
  readonly commission: bigint;
  /** The most that may be taken off this line; absent: its whole commission. */
  readonly max?: bigint;
}

export interface RewardPart {
  readonly key: string;
  readonly rewardId: Id<'CommissionReward'>;
  readonly amount: bigint;
}

const least = (a: bigint, b: bigint): bigint => (a < b ? a : b);

/**
 * What the rewards take off the commission of one shop's lines, line by line in the order given.
 * The line's rate is already the lowest of the shop's own, the Market's and the exclusive
 * customer's, and a reward's rate only counts below it, so the lowest rate wins and rates never add
 * up. An amount takes what the lower rate left. The quote and the hold use this one rule.
 */
export function applyRewards(
  lines: readonly RewardLine[],
  rewards: readonly UsableReward[],
): readonly RewardPart[] {
  const parts: RewardPart[] = [];
  const open = new Map(
    lines.map((line) => [line.key, least(line.commission, line.max ?? line.commission)]),
  );
  const rateUsed = new Set<string>();
  for (const reward of rewards) {
    let remaining = reward.remainingMinor;
    for (const line of lines) {
      if (remaining !== null && remaining <= 0n) break;
      let amount = open.get(line.key)!;
      if (reward.kind === 'RATE') {
        if (reward.rateBps === null || rateUsed.has(line.key)) continue;
        amount = least(amount, line.commission - commissionOn(line.base, reward.rateBps));
      }
      if (remaining !== null) amount = least(amount, remaining);
      if (amount <= 0n) continue;
      parts.push({ key: line.key, rewardId: reward.id, amount });
      open.set(line.key, open.get(line.key)! - amount);
      if (reward.kind === 'RATE') rateUsed.add(line.key);
      if (remaining !== null) remaining -= amount;
    }
  }
  return parts;
}

/** What {@link applyRewards} takes off each line; a line it leaves alone is not in it. */
export function rewardByLine(parts: readonly RewardPart[]): ReadonlyMap<string, bigint> {
  const sums = new Map<string, bigint>();
  for (const part of parts) sums.set(part.key, (sums.get(part.key) ?? 0n) + part.amount);
  return sums;
}

// ---------------------------------------------------------------------------------------------
// What an order holds of a reward

export const REWARD_HOLD_STATUSES = ['HELD', 'USED', 'RELEASED'] as const;
export type RewardHoldStatus = (typeof REWARD_HOLD_STATUSES)[number];

export const REWARD_ENTRY_KINDS = ['HOLD', 'RELEASE', 'RETURN'] as const;
export type RewardEntryKind = (typeof REWARD_ENTRY_KINDS)[number];

/** One movement of a reward for one order line; only ever inserted. */
export interface RewardEntry {
  readonly id: Id<'CommissionRewardEntry'>;
  readonly rewardId: Id<'CommissionReward'>;
  readonly sellerId: Id<'Seller'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly orderLineId: Id<'OrderLine'>;
  readonly kind: RewardEntryKind;
  readonly amount: bigint;
  /** The place of the hold in the order the rewards were used in; its later entries carry it too. */
  readonly position: number;
  /** `RETURN` only. */
  readonly refundId: Id<'Refund'> | null;
  readonly recordedAt: Temporal.Instant;
}

export interface HeldPart {
  readonly rewardId: Id<'CommissionReward'>;
  readonly orderLineId: Id<'OrderLine'>;
  readonly position: number;
  readonly amount: bigint;
}

/** What each hold of a line still covers after its releases, in the order they were used. */
export function heldParts(entries: readonly RewardEntry[]): readonly HeldPart[] {
  return entries
    .filter((entry) => entry.kind === 'HOLD')
    .map(({ rewardId, orderLineId, position, amount }) => ({
      rewardId,
      orderLineId,
      position,
      amount: entries
        .filter(
          (entry) =>
            entry.kind === 'RELEASE' &&
            entry.rewardId === rewardId &&
            entry.orderLineId === orderLineId,
        )
        .reduce((left, entry) => left - entry.amount, amount),
    }))
    .filter((part) => part.amount > 0n)
    .sort((a, b) => a.position - b.position);
}

/** `amount` taken from the parts, the last used first. */
function fromLast(parts: readonly HeldPart[], amount: bigint): readonly bigint[] {
  const taken = parts.map(() => 0n);
  let left = amount;
  for (let index = parts.length - 1; index >= 0 && left > 0n; index -= 1) {
    taken[index] = least(parts[index]!.amount, left);
    left -= taken[index]!;
  }
  return taken;
}

/** The parts of a line cut down to `limit`: what is over it is given back, the last used first. */
export function overLimit(parts: readonly HeldPart[], limit: bigint): readonly HeldPart[] {
  const total = parts.reduce((sum, part) => sum + part.amount, 0n);
  if (total <= limit) return [];
  const over = fromLast(parts, total - limit);
  return parts.flatMap((part, index) =>
    over[index]! > 0n ? [{ ...part, amount: over[index]! }] : [],
  );
}

/**
 * What a refund of `units` of a line gives back to each reward: the same cumulative proportion as
 * the ledger's rows, the last used reward first. It depends only on which units are refunded, never
 * on the order the refunds are recorded in.
 */
export function returnedParts(
  parts: readonly HeldPart[],
  unitsBefore: number,
  units: number,
  lineQuantity: number,
): readonly HeldPart[] {
  const total = parts.reduce((sum, part) => sum + part.amount, 0n);
  const quantity = BigInt(lineQuantity);
  const before = fromLast(parts, reversedAmount(total, BigInt(unitsBefore), quantity));
  const after = fromLast(parts, reversedAmount(total, BigInt(unitsBefore + units), quantity));
  return parts.flatMap((part, index) => {
    const amount = after[index]! - before[index]!;
    return amount > 0n ? [{ ...part, amount }] : [];
  });
}
