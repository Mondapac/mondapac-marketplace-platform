import { parseMinorUnits } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';

// What a buyer can turn points into (marketing plan section 10): the rewards of one published version.
// `loyalty` holds the price in points and the promise; PR 6.3 has the owning module make the reward.

export const REWARD_KINDS = ['COUPON', 'FREE_DELIVERY', 'STORE_CREDIT', 'PLAN'] as const;
export type RewardKind = (typeof REWARD_KINDS)[number];

export const MAX_REWARDS = 30;
export const MAX_REWARD_POINTS = 1_000_000;
export const MAX_REWARD_TIMES = 100;
export const MAX_COUPON_DAYS = 365;
export const MAX_PLAN_MONTHS = 12;
export const MAX_FREE_DELIVERIES = 100;

export type RewardBenefit =
  /** Money off one order of at least `minSpendMinor`, within `days`. */
  | {
      readonly kind: 'COUPON';
      readonly amountMinor: bigint;
      readonly minSpendMinor: bigint;
      readonly days: number;
    }
  | { readonly kind: 'FREE_DELIVERY'; readonly minSpendMinor: bigint; readonly days: number }
  | { readonly kind: 'STORE_CREDIT'; readonly amountMinor: bigint }
  /**
   * A higher level of the buyers' club for some months. `freeDeliveriesPerMonth` takes the place of
   * the plan's own number (R18); null: as the plan has it.
   */
  | {
      readonly kind: 'PLAN';
      readonly planId: Id<'MembershipPlan'>;
      readonly months: number;
      readonly freeDeliveriesPerMonth: number | null;
    };

export interface Reward {
  /** Stays the same from version to version: the reward's price is compared by it. */
  readonly id: Id<'LoyaltyReward'>;
  readonly on: boolean;
  readonly points: number;
  /** How often one buyer may take it; null: no limit. */
  readonly perMonth: number | null;
  readonly perYear: number | null;
  readonly benefit: RewardBenefit;
}

/** A reward as an admin sends it: a new one has no id yet. */
export type RewardDraft = Omit<Reward, 'id'> & { readonly id: Reward['id'] | null };

export interface FieldIssue {
  readonly path: string;
  readonly code: string;
}

const KEYS: Readonly<Record<RewardKind, readonly string[]>> = {
  COUPON: ['amountMinor', 'minSpendMinor', 'days'],
  FREE_DELIVERY: ['minSpendMinor', 'days'],
  STORE_CREDIT: ['amountMinor'],
  PLAN: ['planId', 'months', 'freeDeliveriesPerMonth'],
};
const SHARED_KEYS = ['id', 'kind', 'on', 'points', 'perMonth', 'perYear'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && UUID.test(value);

/** One reward of a request or of a stored version. What is wrong goes to `issues`, by field. */
function readReward(value: unknown, path: string, issues: FieldIssue[]): RewardDraft | null {
  const kind = isObject(value) ? REWARD_KINDS.find((one) => one === value.kind) : undefined;
  if (!isObject(value) || kind === undefined) {
    issues.push({ path: `${path}.kind`, code: 'value' });
    return null;
  }
  const wrong = (field: string, code: string) => issues.push({ path: `${path}.${field}`, code });
  // A misspelt key would drop a limit without a word.
  const known = [...SHARED_KEYS, ...KEYS[kind]];
  if (Object.keys(value).some((key) => !known.includes(key))) {
    issues.push({ path, code: 'unknown-field' });
  }
  const whole = (field: string, least: number, most: number): number => {
    const given = value[field];
    if (typeof given !== 'number' || !Number.isInteger(given) || given < least) {
      wrong(field, 'value');
      return least;
    }
    if (given > most) wrong(field, 'too-much');
    return given;
  };
  const optional = (field: string, least: number, most: number) =>
    (value[field] ?? null) === null ? null : whole(field, least, most);
  const amount = (field: string, least: bigint): bigint => {
    const parsed = parseMinorUnits(value[field]);
    if (parsed.ok && parsed.value >= least) return parsed.value;
    wrong(field, 'value');
    return least;
  };
  const id = value.id ?? null;
  if (id !== null && !isUuid(id)) wrong('id', 'value');
  if (typeof value.on !== 'boolean') wrong('on', 'value');
  const benefit = (): RewardBenefit => {
    switch (kind) {
      case 'COUPON': {
        const amountMinor = amount('amountMinor', 1n);
        const minSpendMinor = amount('minSpendMinor', 0n);
        return { kind, amountMinor, minSpendMinor, days: whole('days', 1, MAX_COUPON_DAYS) };
      }
      case 'FREE_DELIVERY':
        return {
          kind,
          minSpendMinor: amount('minSpendMinor', 0n),
          days: whole('days', 1, MAX_COUPON_DAYS),
        };
      case 'STORE_CREDIT':
        return { kind, amountMinor: amount('amountMinor', 1n) };
      case 'PLAN':
        if (!isUuid(value.planId)) wrong('planId', 'value');
        return {
          kind,
          planId: value.planId as Id<'MembershipPlan'>,
          months: whole('months', 1, MAX_PLAN_MONTHS),
          freeDeliveriesPerMonth: optional('freeDeliveriesPerMonth', 0, MAX_FREE_DELIVERIES),
        };
    }
  };
  return {
    id: id as Reward['id'] | null,
    on: value.on === true,
    points: whole('points', 1, MAX_REWARD_POINTS),
    perMonth: optional('perMonth', 1, MAX_REWARD_TIMES),
    perYear: optional('perYear', 1, MAX_REWARD_TIMES),
    benefit: benefit(),
  };
}

export function readRewards(value: unknown, issues: FieldIssue[]): readonly RewardDraft[] {
  if (!Array.isArray(value)) {
    issues.push({ path: 'rewards', code: 'type' });
    return [];
  }
  if (value.length > MAX_REWARDS) {
    issues.push({ path: 'rewards', code: 'too-many' });
    return [];
  }
  const rewards = value.map((one, index) => readReward(one, `rewards.${index}`, issues));
  const seen = new Set<string>();
  for (const [index, reward] of rewards.entries()) {
    const id = reward?.id ?? null;
    if (id === null) continue;
    if (seen.has(id)) issues.push({ path: `rewards.${index}.id`, code: 'duplicate' });
    seen.add(id);
  }
  return rewards.filter((one) => one !== null);
}

/** The rewards of a stored version, or null when they are not what this code understands. */
export function parseRewards(stored: unknown): readonly Reward[] | null {
  const issues: FieldIssue[] = [];
  const rewards = readRewards(stored, issues);
  const named = rewards.flatMap((one) => (one.id === null ? [] : [{ ...one, id: one.id }]));
  return issues.length > 0 || named.length !== rewards.length ? null : named;
}

/** What a reward gives as plain JSON, amounts as digits. */
export const benefitJson = (benefit: RewardBenefit) =>
  Object.fromEntries(
    Object.entries(benefit).map(([key, value]: [string, unknown]) => [
      key,
      typeof value === 'bigint' ? String(value) : value,
    ]),
  ) as { kind: RewardKind } & Record<string, string | number | null>;

/** A stored benefit, or null when it is not what this code understands. */
export function parseBenefit(stored: unknown): RewardBenefit | null {
  if (!isObject(stored)) return null;
  const issues: FieldIssue[] = [];
  // Read as a whole reward: `points` and `on` belong to the reward around it.
  const reward = readReward({ ...stored, on: true, points: 1 }, 'benefit', issues);
  return issues.length > 0 || reward === null ? null : reward.benefit;
}

/** A reward as plain JSON: what is stored, and what `readRewards` reads. */
export const rewardJson = ({ benefit, ...reward }: RewardDraft) => ({
  ...reward,
  ...benefitJson(benefit),
});
