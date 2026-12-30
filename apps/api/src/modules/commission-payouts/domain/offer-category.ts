import type { Id, Temporal } from '@mondapac/shared-kernel';
import { differenceAt, type CategoryDifferences, type CategoryPath } from './category-difference';
import { nextStartAfter } from './market-commission';

// A product that is moved to a category with a higher commission (ADR-0077; owner decision 30 Dec 2026): the
// move itself happens at once, and the higher commission starts 30 days after its seller was told. Until
// then the Offer pays the lower of the two. What it paid by is written down per Offer, so every way into
// another category counts: a product or a category that moves, a merge, an import.

/** The categories an Offer counts in, nearest first, with their names as they were read. */
export interface NamedPath {
  readonly path: CategoryPath;
  readonly names: readonly string[];
}

/** What an Offer pays its commission by, as it was last written down. */
export interface OfferCategory extends NamedPath {
  readonly offerId: Id<'Offer'>;
  readonly sellerId: Id<'Seller'>;
  /** The product's revision that brought it into its category, as last seen: a later one is a new choice. */
  readonly since: Id<'ProductRevision'> | null;
  /** It is in categories with a higher commission now; its seller was told that it starts then. */
  readonly move: {
    readonly id: Id<'CategoryMove'>;
    readonly path: CategoryPath;
    readonly startsAt: Temporal.Instant;
  } | null;
}

/** One change a seller is told of: the products that went from one place to another. */
export interface CategoryMove {
  readonly id: Id<'CategoryMove'>;
  readonly sellerId: Id<'Seller'>;
  readonly from: string;
  readonly to: string;
  /** The points before and after, as they are planned for the start. */
  readonly beforeBps: number;
  readonly afterBps: number;
  readonly products: number;
  readonly createdAt: Temporal.Instant;
  readonly startsAt: Temporal.Instant;
  /** No product waits for it any more. `told`: all of them went back, so its seller hears of it. */
  readonly cancelled: { readonly at: Temporal.Instant; readonly told: boolean } | null;
}

type Kept = Pick<OfferCategory, 'path' | 'move'>;

const hasPassed = (at: Temporal.Instant, now: Temporal.Instant): boolean =>
  at.epochMilliseconds <= now.epochMilliseconds;

/** The categories the seller was told of: the new ones from the start of the change on. */
export const pathToldOf = ({ path, move }: Kept, at: Temporal.Instant): CategoryPath =>
  move !== null && hasPassed(move.startsAt, at) ? move.path : path;

/** The points an Offer pays now: never more than in the categories its seller was told of. */
export function offerDifferenceAt(
  differences: CategoryDifferences,
  current: CategoryPath,
  kept: Kept | undefined,
  at: Temporal.Instant,
): number | null {
  const here = differenceAt(differences, current, at);
  if (kept === undefined) return here;
  const told = differenceAt(differences, pathToldOf(kept, at), at);
  return (told ?? 0) < (here ?? 0) ? told : here;
}

/** When those points may be other ones. */
export function nextOfferDifferenceStart(
  differences: CategoryDifferences,
  current: CategoryPath,
  kept: Kept | undefined,
  at: Temporal.Instant,
): Temporal.Instant | null {
  const paths = [current, ...(kept === undefined ? [] : [kept.path, kept.move?.path ?? []])];
  const starts = paths.flat().flatMap((categoryId) => differences.get(categoryId) ?? []);
  const move = kept?.move ? [{ startsAt: kept.move.startsAt, value: null }] : [];
  return nextStartAfter([...starts, ...move], at);
}

/**
 * Whether the Offer would pay more in `to` than in `from` at any time from `now` until `until`. What gets
 * higher in `to` after that is told to every seller as a change of that category.
 */
export function isWorseUntil(
  differences: CategoryDifferences,
  from: CategoryPath,
  to: CategoryPath,
  now: Temporal.Instant,
  until: Temporal.Instant,
): boolean {
  const starts = [...from, ...to]
    .flatMap((categoryId) => differences.get(categoryId) ?? [])
    .flatMap(({ startsAt }) => (startsAt === null ? [] : [startsAt]))
    .filter((startsAt) => !hasPassed(startsAt, now) && hasPassed(startsAt, until));
  return [now, ...starts].some(
    (at) => (differenceAt(differences, to, at) ?? 0) > (differenceAt(differences, from, at) ?? 0),
  );
}

/** What to do with an Offer that is, or may be, in other categories than the ones written down. */
export type CategoryStep =
  /** Nothing to write down. */
  | 'none'
  /** It counts in its categories of now at once; a change that waited for it is off. */
  | 'adopt'
  /** Its seller has to be told: the higher commission waits. */
  | 'tell'
  /** Its seller was told of at least as much: that change goes on with the new categories. */
  | 'keep-start';

export const samePath = (a: CategoryPath, b: CategoryPath): boolean =>
  a.length === b.length && a.every((id, index) => id === b[index]);

export function categoryStep(
  differences: CategoryDifferences,
  kept: Kept,
  current: CategoryPath,
  now: Temporal.Instant,
  /** When a change that is told now would start. */
  nextStart: Temporal.Instant,
): CategoryStep {
  const waiting = kept.move !== null && !hasPassed(kept.move.startsAt, now) ? kept.move : null;
  const told = pathToldOf(kept, now);
  if (waiting === null) {
    if (samePath(told, current)) return kept.move === null ? 'none' : 'adopt';
    return isWorseUntil(differences, told, current, now, nextStart) ? 'tell' : 'adopt';
  }
  if (!isWorseUntil(differences, told, current, now, waiting.startsAt)) return 'adopt';
  if (samePath(waiting.path, current)) return 'none';
  const { startsAt } = waiting;
  return isWorseUntil(differences, waiting.path, current, startsAt, startsAt)
    ? 'tell'
    : 'keep-start';
}

/** The longest place a notice names; of a deeper one the upper categories are left out. */
const LABEL_LENGTH = 300;

function label(names: readonly string[]): string {
  const [last = '', ...above] = names;
  let text = last;
  for (const [index, name] of above.entries()) {
    const longer = `${name} > ${text}`;
    const more = index < above.length - 1 ? '… > ' : '';
    if (more.length + longer.length > LABEL_LENGTH) return `… > ${text}`;
    text = longer;
  }
  return text;
}

/**
 * Where the products went from and to, as "Pantry > Dates". When a category moved with everything in it,
 * its products share the lower part of their path: it is left out, so they are one change for the seller.
 */
export function movedBetween(from: NamedPath, to: NamedPath): { from: string; to: string } {
  let shared = 0;
  while (shared < from.path.length && from.path[shared] === to.path[shared]) shared += 1;
  const below = Math.max(shared - 1, 0);
  return { from: label(from.names.slice(below)), to: label(to.names.slice(below)) };
}
