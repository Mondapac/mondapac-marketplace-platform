import { canonicalJson } from '@mondapac/shared-kernel';
import { isRecord } from '../library/piece';
import type { BenefitKey } from '../library/benefits';
import type { ConditionKey } from '../library/conditions';
import type { ConditionTree, ConditionUse, DraftContent, PlanOffer } from '../version-content';
import { BETTER, type Better } from './best-benefit';

// What changes between two versions of a plan and whom it is good for (membership plan v5.2 sections
// 13 and 14; build PR 0.4). The compare page shows the list; publishing asks two questions of it: is
// anything worse for members (30 days' notice), and does it lower a condition, raise a benefit or
// change a price or rate (a second person looks at it). A change this file cannot judge counts as
// both, so an unknown piece never slips past either rule.

export const CHANGE_PARTS = [
  'presentation',
  'audience',
  'entryConditions',
  'stayConditions',
  'benefits',
  'lifeCycle',
  'offers',
] as const;
export type ChangePart = (typeof CHANGE_PARTS)[number];

export interface Effect {
  /** Something in it is better for members: a lower condition, a higher benefit. */
  readonly better: boolean;
  /** Something in it is worse for members. */
  readonly worse: boolean;
}

export interface VersionChange extends Effect {
  readonly part: ChangePart;
  /** The field, the benefit's key or the kind of offer; null for a whole condition tree. */
  readonly key: string | null;
  /** Null when the version does not have it. */
  readonly before: unknown;
  readonly after: unknown;
  /** A price or a commission rate. */
  readonly price: boolean;
}

const NONE: Effect = { better: false, worse: false };
const BETTER_ONLY: Effect = { better: true, worse: false };
const WORSE_ONLY: Effect = { better: false, worse: true };
const BOTH: Effect = { better: true, worse: true };

const join = (effects: readonly Effect[]): Effect => ({
  better: effects.some((effect) => effect.better),
  worse: effects.some((effect) => effect.worse),
});

function same(a: unknown, b: unknown): boolean {
  const left = canonicalJson(a);
  const right = canonicalJson(b);
  return left.ok && right.ok && left.value === right.value;
}

/** A field as a number; null in an optional field is "no limit". NaN when it is not a size. */
function sizeOf(value: unknown): number {
  if (value === null) return Infinity;
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return isRecord(value) && typeof value.amountMinor === 'number' ? value.amountMinor : NaN;
}

/** Of a list the member may choose from or match one of: what was taken out and what was added. */
const listEffect = (before: readonly unknown[], after: readonly unknown[]): Effect => ({
  better: after.some((entry) => !before.includes(entry)),
  worse: before.some((entry) => !after.includes(entry)),
});

/** Every field of a value on its own: a mixed change is both better and worse. */
function valueEffect(better: Better, before: unknown, after: unknown): Effect {
  if (!isRecord(before) || !isRecord(after)) return BOTH;
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  return join(
    [...names].map((name) => {
      const [left, right] = [before[name], after[name]];
      if (same(left, right)) return NONE;
      const rule = better.find((entry) => entry.field === name);
      if (rule === undefined) return BOTH;
      if (Array.isArray(left) && Array.isArray(right)) return listEffect(left, right);
      const [a, b] =
        rule.prefer === 'listed'
          ? [-rule.order!.indexOf(left as string), -rule.order!.indexOf(right as string)]
          : [sizeOf(left), sizeOf(right)];
      if (Number.isNaN(a) || Number.isNaN(b) || a === b) return BOTH;
      return b > a === (rule.prefer !== 'low') ? BETTER_ONLY : WORSE_ONLY;
    }),
  );
}

const high = (field: string) => ({ field, prefer: 'high' }) as const;
const low = (field: string) => ({ field, prefer: 'low' }) as const;

/** What makes each condition easier to meet. */
const EASIER: Readonly<Record<ConditionKey, Better>> = {
  'orders.spend': [low('amount'), high('days')],
  'orders.count': [low('count'), high('days'), low('minOrder')],
  'orders.sellers': [low('count'), high('days')],
  // More days may bring in a bad month or a good one.
  'orders.refund-rate': [high('maxBps')],
  'customers.account-age': [low('minDays')],
  'customers.group': [high('groupIds')],
  'area.service-area': [high('codes')],
  'sellers.health-score': [low('minScore'), low('months')],
  'sellers.sales': [low('amount'), high('days')],
  'sellers.business-activity': [high('codes')],
  'sellers.store-age': [low('minDays')],
};

const isUse = (item: ConditionTree['items'][number]): item is ConditionUse => 'key' in item;

/** The conditions by key, or null when the tree has groups or a key twice. */
function byKey(tree: ConditionTree): ReadonlyMap<string, unknown> | null {
  const uses = tree.items.filter(isUse);
  const map = new Map(uses.map((use) => [use.key, use.value as unknown]));
  return map.size === tree.items.length ? map : null;
}

type TreePart = 'audience' | 'entryConditions' | 'stayConditions';

/** What no condition at all means in each part, as the step from it to some conditions. */
const FROM_EMPTY: Readonly<Record<TreePart, Effect>> = {
  // Everyone, then only some.
  audience: WORSE_ONLY,
  // No way in by conditions, then one.
  entryConditions: BETTER_ONLY,
  // The entry conditions, then others.
  stayConditions: BOTH,
};

function treeEffect(part: TreePart, before: ConditionTree, after: ConditionTree): Effect {
  if (same(before, after)) return NONE;
  if (before.items.length === 0 || after.items.length === 0) {
    if (before.items.length === after.items.length) return NONE;
    const { better, worse } = FROM_EMPTY[part];
    return before.items.length === 0 ? { better, worse } : { better: worse, worse: better };
  }
  const [left, right] = [byKey(before), byKey(after)];
  if (left === null || right === null) return BOTH;
  // With one condition "all" and "any" are the same.
  const modes = [before, after].flatMap((tree) => (tree.items.length > 1 ? [tree.mode] : []));
  const effects: Effect[] = [];
  if (modes.length === 2 && modes[0] !== modes[1]) {
    effects.push(modes[1] === 'any' ? BETTER_ONLY : WORSE_ONLY);
    if (left.size !== right.size || [...left.keys()].some((key) => !right.has(key))) return BOTH;
  }
  const mode = modes.at(-1);
  for (const [key, value] of left) {
    if (right.has(key)) {
      effects.push(valueEffect(EASIER[key as ConditionKey] ?? [], value, right.get(key)));
    } else {
      effects.push(mode === undefined ? BOTH : mode === 'all' ? BETTER_ONLY : WORSE_ONLY);
    }
  }
  for (const key of right.keys()) {
    if (!left.has(key)) {
      effects.push(mode === undefined ? BOTH : mode === 'all' ? WORSE_ONLY : BETTER_ONLY);
    }
  }
  return join(effects);
}

const LIFE_CYCLE: Better = [high('lengthDays'), high('graceDays')];
const OFFER: Better = [low('price'), high('months'), high('trialDays'), high('capacity')];

/** The offers by a stable name: the kind, and its place among those of the same kind. */
function offersByName(offers: readonly PlanOffer[]): ReadonlyMap<string, PlanOffer> {
  const map = new Map<string, PlanOffer>();
  for (const offer of offers) {
    const place = [...map.values()].filter((other) => other.kind === offer.kind).length;
    map.set(place === 0 ? offer.kind : `${offer.kind}-${place + 1}`, offer);
  }
  return map;
}

/** The named entries of two versions, each once, in the order they are first seen. */
function* pairs<T>(
  before: ReadonlyMap<string, T>,
  after: ReadonlyMap<string, T>,
): Generator<readonly [string, T | null, T | null]> {
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    yield [key, before.get(key) ?? null, after.get(key) ?? null];
  }
}

const presence = (before: unknown, after: unknown): Effect | null =>
  before === null ? BETTER_ONLY : after === null ? WORSE_ONLY : null;

/** Every difference from `before` (null: the plan has no version yet) to `after`. */
export function versionChanges(
  before: DraftContent | null,
  after: DraftContent,
): readonly VersionChange[] {
  const changes: VersionChange[] = [];
  const add = (
    part: ChangePart,
    key: string | null,
    [old, next]: readonly [unknown, unknown],
    effect: Effect,
    price = false,
  ) => changes.push({ part, key, before: old, after: next, ...effect, price });

  for (const field of ['names', 'descriptions', 'tone', 'visibility'] as const) {
    const old = before?.presentation[field] ?? null;
    const next = after.presentation[field];
    if (!same(old, next)) add('presentation', field, [old, next], NONE);
  }
  for (const part of ['audience', 'entryConditions', 'stayConditions'] as const) {
    const old = before?.[part] ?? null;
    const next = after[part];
    if (old === null) {
      if (next.items.length > 0) add(part, null, [null, next], NONE);
    } else {
      const effect = treeEffect(part, old, next);
      const bothEmpty = old.items.length === 0 && next.items.length === 0;
      if (!same(old, next) && !bothEmpty) add(part, null, [old, next], effect);
    }
  }
  const benefits = (content: DraftContent | null) =>
    new Map((content?.benefits ?? []).map((use) => [use.key, use.value]));
  for (const [key, old, next] of pairs(benefits(before), benefits(after))) {
    if (same(old, next)) continue;
    const effect = presence(old, next) ?? valueEffect(BETTER[key as BenefitKey] ?? [], old, next);
    add('benefits', key, [old, next], effect, key === 'commission.rate');
  }
  for (const field of ['lengthDays', 'graceDays', 'reminderDays'] as const) {
    const old = before === null ? null : before.lifeCycle[field];
    const next = after.lifeCycle[field];
    if (before === null || same(old, next)) continue;
    const effect =
      field === 'reminderDays'
        ? NONE
        : valueEffect(LIFE_CYCLE, { [field]: old }, { [field]: next });
    add('lifeCycle', field, [old, next], effect);
  }
  const offers = (content: DraftContent | null) => offersByName(content?.offers ?? []);
  for (const [key, old, next] of pairs(offers(before), offers(after))) {
    if (same(old, next)) continue;
    const effect = presence(old, next) ?? valueEffect(OFFER, { ...old }, { ...next });
    add('offers', key, [old, next], effect, !same(old?.price ?? null, next?.price ?? null));
  }
  return changes;
}

export const worseForMembers = (changes: readonly VersionChange[]): boolean =>
  changes.some((change) => change.worse);

/** Lowers a condition, raises a benefit or changes a price or a rate: a second person looks at it. */
export const needsSecondPerson = (changes: readonly VersionChange[]): boolean =>
  changes.some((change) => change.better || change.price);
