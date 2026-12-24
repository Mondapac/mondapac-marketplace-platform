import type { Temporal } from '@mondapac/shared-kernel';
import type { ConditionGroup, ConditionTree, ConditionUse } from '../version-content';

// The conditions of a plan against what is known of a member (membership plan v5.2 section 17; build
// PR 0.2). Three answers, never two: what cannot be read is `unknown`, and `unknown` neither lets a
// member in nor puts one out. Pure: the facts are read before and handed in.

export type Verdict = 'met' | 'not-met' | 'unknown';

/** What a member bought in one period (`countingWindow` of the order counting). */
export interface PurchaseSum {
  /** Paid for goods and kept, in minor units of the Market's currency. */
  readonly spend: bigint;
  readonly orders: number;
}
export interface PurchaseTotals {
  /** Every refund taken out: what reaches a level, or keeps it for the next period. */
  readonly earned: PurchaseSum;
  /** Refunds for a fault of the seller or the delivery left in: what a level already held rests on. */
  readonly holding: PurchaseSum;
}

/** The period a condition looks at: its last calendar day is the day of `lastDay` in the zone. */
export interface Moment {
  readonly lastDay: Temporal.Instant;
  /** Purchases delivered at or after this are left out; later than `lastDay` to look further on. */
  readonly until: Temporal.Instant;
}

/** One read of a member's purchases; the length and the smallest order come from the condition. */
export interface PurchaseQuestion extends Moment {
  readonly days: number;
  readonly minimumOrderMinor: number;
}

/** The answer to a question; null when it is not known. */
export type Purchases = (question: PurchaseQuestion) => PurchaseTotals | null;

/** The conditions that rest on purchases; only these can be undone by a refund. */
const PURCHASE_KEYS: readonly string[] = ['orders.spend', 'orders.count'];
export const isPurchaseCondition = (use: ConditionUse): boolean => PURCHASE_KEYS.includes(use.key);

/** What `use` asks of the purchases. The value was checked by the library when it was read. */
export function purchaseQuestion(use: ConditionUse, moment: Moment): PurchaseQuestion {
  const minimum = use.value.minOrder as { readonly amountMinor: number } | undefined;
  return {
    ...moment,
    days: use.value.days as number,
    minimumOrderMinor: minimum?.amountMinor ?? 0,
  };
}

/** A condition with its answer; `have` and `need` are minor units or a count. */
export interface ConditionResult {
  readonly key: string;
  readonly value: ConditionUse['value'];
  readonly verdict: Verdict;
  /** Null when it is not known. */
  readonly have: bigint | null;
  readonly need: bigint | null;
}
export interface GroupResult {
  readonly mode: 'all' | 'any';
  readonly verdict: Verdict;
  readonly items: readonly (ConditionResult | GroupResult)[];
}

type Leaf = (use: ConditionUse) => ConditionResult;

export const isGroup = (item: ConditionUse | ConditionGroup): item is ConditionGroup =>
  'items' in item;

/** "all": one that is not met decides; "any": one that is met decides; else what is not known does. */
export function join(mode: 'all' | 'any', verdicts: readonly Verdict[]): Verdict {
  const deciding = mode === 'all' ? 'not-met' : 'met';
  if (verdicts.includes(deciding)) return deciding;
  if (verdicts.includes('unknown')) return 'unknown';
  // "any" of nothing never gets here: the caller says what an empty tree means.
  return mode === 'all' ? 'met' : 'not-met';
}

function evaluate(tree: ConditionTree | ConditionGroup, leaf: Leaf): GroupResult {
  const items = tree.items.map((item) => (isGroup(item) ? evaluate(item, leaf) : leaf(item)));
  return {
    mode: tree.mode,
    verdict: join(
      tree.mode,
      items.map((item) => item.verdict),
    ),
    items,
  };
}

const plain = (use: ConditionUse, verdict: Verdict): ConditionResult => ({
  key: use.key,
  value: use.value,
  verdict,
  have: null,
  need: null,
});

function needOf(use: ConditionUse): bigint {
  return BigInt(
    use.key === 'orders.spend'
      ? (use.value.amount as { readonly amountMinor: number }).amountMinor
      : (use.value.count as number),
  );
}

/**
 * The tree at `moment`. A condition with no source of data yet (its library piece is `planned`) is
 * `unknown`.
 */
export function evaluateTree(
  tree: ConditionTree,
  moment: Moment,
  purchases: Purchases,
  sum: keyof PurchaseTotals = 'earned',
): GroupResult {
  return evaluate(tree, (use) => {
    if (!isPurchaseCondition(use)) return plain(use, 'unknown');
    const totals = purchases(purchaseQuestion(use, moment));
    const need = needOf(use);
    if (totals === null) return { ...plain(use, 'unknown'), need };
    const have = use.key === 'orders.spend' ? totals[sum].spend : BigInt(totals[sum].orders);
    return { ...plain(use, have >= need ? 'met' : 'not-met'), have, need };
  });
}

/**
 * Whether refunds took away what the tree rested on: it is not met now, and would be if every
 * purchase condition were. So a condition of another kind never ends a level inside its period.
 */
export function refundsUndid(tree: ConditionTree, moment: Moment, purchases: Purchases): boolean {
  if (evaluateTree(tree, moment, purchases, 'holding').verdict !== 'not-met') return false;
  const without = evaluate(tree, (use) => plain(use, isPurchaseCondition(use) ? 'met' : 'unknown'));
  return without.verdict === 'met';
}

/** Every condition of the tree, the groups opened. */
export const conditionsOf = (tree: ConditionTree): readonly ConditionUse[] =>
  tree.items.flatMap((item) => (isGroup(item) ? item.items : [item]));
