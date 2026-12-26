import {
  COUNTRY,
  groupKey,
  groupOf,
  isInScope,
  rowKindOf,
  type MapLevels,
  type MapScope,
  type PostcodePlace,
} from './seller-map-places';

// The money of the seller map and its small-group rule (ADR-0074 decision 7.1). Money is worked out
// from every seller of the period: no function here takes a filter.

/** Money of a group is shown only for this many selling sellers or more. */
export const MIN_SELLING_SELLERS = 5;

/** What one seller sold in the period, and where it counts. */
export interface SellerMoney {
  readonly place: PostcodePlace;
  readonly amount: bigint;
  /** At least one paid order in the period, whatever its standing now. */
  readonly sold: boolean;
  /** Approved now, with a paid order in the period: the only ones that count towards the five. */
  readonly selling: boolean;
}

/** The money of one group. Never a zero that stands for "not shown". */
export type MoneyFigure =
  | { readonly status: 'shown'; readonly amount: bigint }
  /** In the sum "Other areas" of this answer. */
  | { readonly status: 'merged' }
  /** Too few selling sellers, here or in the group above it. */
  | { readonly status: 'withheld' };

export interface MoneyOfScope {
  readonly total: MoneyFigure;
  /** By group code (`groupOf`). A group nobody of the scope is in has no entry: `noMoney`. */
  readonly groups: ReadonlyMap<string, MoneyFigure>;
  /** For a group without an entry. */
  readonly noMoney: MoneyFigure;
  /** The sum of the merged groups; null when none is merged. */
  readonly otherAreas: bigint | null;
}

export interface MoneyRule {
  /** The viewer may see the sales of a postcode, so of one shop: nothing is merged. */
  readonly everyAmount: boolean;
  /**
   * The viewer may see who sells. Then "nobody here sold anything" is known already, and a zero is
   * shown as one; else such a group is small like any other.
   */
  readonly mayKnowWhoSells: boolean;
}

interface Group {
  readonly code: string;
  readonly amount: bigint;
  readonly selling: number;
  /** Nobody in it sold anything: there is no seller whose sales it could give away. */
  readonly quiet: boolean;
}

const WITHHELD: MoneyFigure = Object.freeze({ status: 'withheld' });
const MERGED: MoneyFigure = Object.freeze({ status: 'merged' });
const NOTHING: MoneyFigure = Object.freeze({ status: 'shown', amount: 0n });

function sumOf(code: string, sellers: readonly SellerMoney[]): Group {
  let amount = 0n;
  let selling = 0;
  let quiet = true;
  for (const seller of sellers) {
    amount += seller.amount;
    if (seller.selling) selling += 1;
    if (seller.sold || seller.amount !== 0n) quiet = false;
  }
  return { code, amount, selling, quiet };
}

function groupsOf(
  sellers: readonly SellerMoney[],
  scope: MapScope,
  levels: MapLevels,
): readonly Group[] {
  const kind = rowKindOf(scope, levels);
  const members = new Map<string, SellerMoney[]>();
  for (const seller of sellers) {
    const code = groupOf(seller.place, kind);
    const known = members.get(code);
    if (known === undefined) members.set(code, [seller]);
    else known.push(seller);
  }
  return [...members].map(([code, own]) => sumOf(code, own));
}

/**
 * The groups that go into "Other areas": each with fewer than five selling sellers, then the next
 * smallest until the row holds five. A tie is broken by the group's fixed code, so the same data
 * always merges the same way. Empty: nothing to merge.
 */
export function mergedGroups(
  groups: readonly Pick<Group, 'code' | 'selling' | 'quiet'>[],
  mayKnowWhoSells: boolean,
): ReadonlySet<string> {
  const counted = groups
    .filter(({ quiet }) => !(quiet && mayKnowWhoSells))
    .sort((a, b) => a.selling - b.selling || (a.code < b.code ? -1 : 1));
  const merged = new Set<string>();
  let selling = 0;
  for (const group of counted) {
    if (
      group.selling >= MIN_SELLING_SELLERS &&
      (merged.size === 0 || selling >= MIN_SELLING_SELLERS)
    ) {
      break;
    }
    merged.add(group.code);
    selling += group.selling;
  }
  return merged;
}

/**
 * The money of a scope and its groups. `sellers` is every seller of the Market with a sale in the
 * period (and any others): the levels above the scope are worked out from them here, so a group that was
 * merged above gives no money below, whatever the client opened.
 */
export function moneyOfScope(
  sellers: readonly SellerMoney[],
  scope: MapScope,
  levels: MapLevels,
  rule: MoneyRule,
): MoneyOfScope {
  const own = sellers.filter(({ place }) => isInScope(place, scope));
  const total = sumOf('total', own);
  const groups = groupsOf(own, scope, levels);
  if (rule.everyAmount) {
    return {
      total: { status: 'shown', amount: total.amount },
      groups: new Map(groups.map(({ code, amount }) => [code, { status: 'shown', amount }])),
      noMoney: NOTHING,
      otherAreas: null,
    };
  }
  const nothing = rule.mayKnowWhoSells ? NOTHING : WITHHELD;
  const hidden = isHiddenAbove(sellers, scope, levels, rule);
  if (!hidden && total.quiet && rule.mayKnowWhoSells) {
    return {
      total: NOTHING,
      groups: new Map(groups.map(({ code }) => [code, NOTHING])),
      noMoney: NOTHING,
      otherAreas: null,
    };
  }
  if (hidden || total.selling < MIN_SELLING_SELLERS) {
    return {
      total: WITHHELD,
      groups: new Map(groups.map(({ code }) => [code, WITHHELD])),
      noMoney: WITHHELD,
      otherAreas: null,
    };
  }
  if (rowKindOf(scope, levels) === null) {
    // An area while no council is known: no rows, so nothing to merge into and nothing to list.
    const quiet = groups.filter((group) => group.quiet && rule.mayKnowWhoSells);
    const zeros = new Set(quiet.map(({ code }) => code));
    return {
      total: { status: 'shown', amount: total.amount },
      groups: new Map(groups.map(({ code }) => [code, zeros.has(code) ? NOTHING : WITHHELD])),
      noMoney: nothing,
      otherAreas: null,
    };
  }
  const merged = mergedGroups(groups, rule.mayKnowWhoSells);
  return {
    total: { status: 'shown', amount: total.amount },
    groups: new Map(
      groups.map(({ code, amount }) => [
        code,
        merged.has(code) ? MERGED : { status: 'shown', amount },
      ]),
    ),
    noMoney: nothing,
    otherAreas:
      merged.size === 0
        ? null
        : groups.reduce((sum, { code, amount }) => (merged.has(code) ? sum + amount : sum), 0n),
  };
}

/**
 * Whether a level above the scope gives no money for it: the group on the way down is in an "Other
 * areas", or the level itself has too few selling sellers. Opening a group never says more than its row.
 */
function isHiddenAbove(
  sellers: readonly SellerMoney[],
  scope: MapScope,
  levels: MapLevels,
  rule: MoneyRule,
): boolean {
  const path: { readonly parent: MapScope; readonly code: string }[] = [];
  if (scope.region !== null) path.push({ parent: COUNTRY, code: scope.region });
  if (scope.area !== null) {
    path.push({ parent: { region: scope.region, area: null }, code: scope.area });
  }
  return path.some(({ parent, code }) => {
    const siblings = groupsOf(
      sellers.filter(({ place }) => isInScope(place, parent)),
      parent,
      levels,
    );
    const selling = siblings.reduce((sum, group) => sum + group.selling, 0);
    const quiet = rule.mayKnowWhoSells && siblings.every((group) => group.quiet);
    return (
      (selling < MIN_SELLING_SELLERS && !quiet) ||
      mergedGroups(siblings, rule.mayKnowWhoSells).has(groupKey(code))
    );
  });
}
