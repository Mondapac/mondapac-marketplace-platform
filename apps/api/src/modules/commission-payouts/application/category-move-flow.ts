import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  categoriesInUse,
  differenceAt,
  type CategoryDifferences,
} from '../domain/category-difference';
import { earliestDay, WORSE_NOTICE_HOURS } from '../domain/market-commission-change';
import {
  categoryStep,
  movedBetween,
  pathToldOf,
  samePath,
  type CategoryMove,
  type NamedPath,
  type OfferCategory,
} from '../domain/offer-category';
import { valueAt } from '../domain/market-commission';
import { HIDDEN_CATEGORY } from './category-difference-flow';
import type { CommissionPayoutsDependencies } from './commission-payouts-dependencies';
import type { CategoryDifferenceRepository } from './ports/category-difference.repository';
import type { CommissionOffer } from './ports/commission-categories';

// What happens to the commission when a product comes into other categories (ADR-0077; owner decision 30 Dec
// 2026). A lower one counts at once. A higher one starts 30 days later, after a mail: until then checkout takes
// the lower of the two (`offerDifferenceAt`). A run compares each Offer with what is written down of it, so
// nothing in catalog has to say that it moved something, and no way of moving can be forgotten.

export type CategoryMoveDependencies = Pick<
  CommissionPayoutsDependencies,
  | 'unitOfWork'
  | 'marketCommission'
  | 'categories'
  | 'offerCategories'
  | 'sellerSettings'
  | 'policy'
  | 'ids'
  | 'clock'
> & { readonly differences: Pick<CategoryDifferenceRepository, 'lock'> };

export interface CategoryMovesFollowed {
  /** Offers looked at; 0 while no category has a difference. */
  readonly offers: number;
  /** Changes sellers have to be told of. */
  readonly scheduled: number;
  readonly cancelled: number;
}

/** Offers written per statement. */
const WRITE_BATCH = 500;
/** One change of a seller is one unit, however many Offers it has. */
const UNIT_TIMEOUT_MS = 30_000;

interface Waiting {
  readonly offer: CommissionOffer;
  readonly kept: OfferCategory;
}

type MoveId = Id<'CategoryMove'>;
/** Per change what left it in this run for a category that counts at once, and the points it pays there. */
type WentBack = Map<
  MoveId,
  { readonly products: Set<Id<'Product'>>; readonly points: Set<number> }
>;

/**
 * Follows every Offer of the Market into its categories of now. Two runs may overlap: each unit takes the lock
 * of the Market and looks again at what is written down, so a seller is told of one change once.
 */
export async function followCategoryMoves(
  deps: CategoryMoveDependencies,
  context: CallContext,
): Promise<Result<CategoryMovesFollowed, { readonly code: 'access.denied' }>> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  const { market } = context;
  const settings = deps.policy.settings(market);
  const nothing = { offers: 0, scheduled: 0, cancelled: 0 };
  if (settings === null) return ok(nothing);
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.marketCommission.differences(market)),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const differences = read.value;
  const back: WentBack = new Map();
  if (!categoriesInUse(differences, now)) {
    // Every category costs the same. What was written down would be old when the next difference comes.
    const cancelled = await locked(deps, context, async () => {
      await deps.offerCategories.clear(market);
      return cancelLeft(deps, context, back);
    });
    return ok({ ...nothing, cancelled });
  }
  const startsAt = earliestDay(WORSE_NOTICE_HOURS, now, settings.timeZone)
    .toZonedDateTime(settings.timeZone)
    .toInstant();
  const run = { deps, context, now, startsAt, differences, back };
  const nodes = await deps.categories.all(context);
  const names = new Map(nodes.map(({ id, name }) => [id, name ?? HIDDEN_CATEGORY] as const));
  const nameOf = (id: Id<'Category'>) => names.get(id);

  const told: Waiting[] = [];
  let offers = 0;
  let after: Id<'Offer'> | null = null;
  for (;;) {
    // Asked outside the unit: a call into another module.
    const page: Awaited<ReturnType<typeof deps.categories.offersAfter>> =
      await deps.categories.offersAfter(context, after);
    offers += page.offers.length;
    told.push(...(await followPage(run, page, after, nameOf)));
    if (page.next === null) break;
    after = page.next;
  }

  let [scheduled, cancelled] = [0, 0];
  const failures: unknown[] = [];
  for (const change of changesOf(run, told, nameOf)) {
    try {
      const done = await locked(deps, context, () => schedule(run, change, nameOf));
      if (done === null) continue;
      scheduled += 1;
      cancelled += done;
    } catch (error) {
      // One change that cannot be written does not keep the notices of the other sellers back.
      failures.push(error);
    }
  }
  cancelled += await locked(deps, context, () => cancelLeft(deps, context, back));
  if (failures.length > 0) throw new AggregateError(failures, 'category moves not written');
  return ok({ offers, scheduled, cancelled });
}

/** One unit that is alone with the Market's differences and what is written down of its Offers. */
async function locked<T>(
  deps: CategoryMoveDependencies,
  { market }: CallContext,
  work: () => Promise<T>,
): Promise<T> {
  const done = await deps.unitOfWork.run<T, never>(
    market,
    async () => {
      await deps.differences.lock(market);
      return ok(await work());
    },
    { timeoutMs: UNIT_TIMEOUT_MS },
  );
  if (!done.ok) throw new Error('a unit that refuses nothing was refused');
  return done.value;
}

/**
 * Writes one change down with the Offers that wait for it. What it takes the place of is cancelled in the same
 * unit and its seller is not told. Answers how many those were; null: another run was first.
 */
async function schedule(
  { deps, context, now, startsAt }: Run,
  { move, waiting }: Change,
  nameOf: NameOf,
): Promise<number | null> {
  const { market } = context;
  const { offerCategories } = deps;
  const still: Waiting[] = [];
  for (let i = 0; i < waiting.length; i += WRITE_BATCH) {
    const batch = waiting.slice(i, i + WRITE_BATCH);
    const written = await offerCategories.of(
      market,
      batch.map(({ offer }) => offer.offerId),
    );
    still.push(...batch.filter(({ offer, kept }) => sameRow(written.get(offer.offerId), kept)));
  }
  if (still.length === 0) return null;
  await offerCategories.addMove(market, { ...move, products: productsOf(still) });
  for (let i = 0; i < still.length; i += WRITE_BATCH) {
    await offerCategories.replace(
      market,
      still.slice(i, i + WRITE_BATCH).map(({ offer, kept }) => ({
        ...keptNow(kept, now, nameOf),
        ...{ sellerId: offer.sellerId, since: laterOf(kept.since, offer.categorySince) },
        move: { id: move.id, path: offer.path, startsAt },
      })),
    );
  }
  const replaced = new Set(still.flatMap(({ kept }) => kept.move?.id ?? []));
  // Not the time the run began: an overlapping run may have written the change since.
  const at = deps.clock.now();
  const left = (await offerCategories.withoutOffers(market, at)).filter(({ id }) =>
    replaced.has(id),
  );
  for (const { id } of left) await offerCategories.cancelMove(market, id, { at, told: false });
  return left.length;
}

const sameRow = (written: OfferCategory | undefined, kept: OfferCategory): boolean =>
  written !== undefined &&
  written.move?.id === kept.move?.id &&
  samePath(written.path, kept.path) &&
  samePath(written.move?.path ?? [], kept.move?.path ?? []);

/** The newer of two revisions (their ids are in the order they were made): a merge can bring an old one back. */
const laterOf = (a: OfferCategory['since'], b: OfferCategory['since']): OfferCategory['since'] =>
  a === null || (b !== null && b > a) ? b : a;

const productsOf = (waiting: readonly Waiting[]): number =>
  new Set(waiting.map(({ offer }) => offer.productId)).size;

interface Run {
  readonly deps: CategoryMoveDependencies;
  readonly context: CallContext;
  readonly now: Temporal.Instant;
  /** When a change that is told now starts. */
  readonly startsAt: Temporal.Instant;
  readonly differences: CategoryDifferences;
  readonly back: WentBack;
}
interface Change {
  readonly move: CategoryMove;
  readonly waiting: readonly Waiting[];
}
type NameOf = (id: Id<'Category'>) => string | undefined;

const namesOf = (path: NamedPath['path'], nameOf: NameOf): readonly string[] =>
  path.map((id) => nameOf(id) ?? HIDDEN_CATEGORY);

/** What was written down, once a change that started is what holds; with the names of today where there are. */
function keptNow(kept: OfferCategory, now: Temporal.Instant, nameOf: NameOf): OfferCategory {
  const path = pathToldOf(kept, now);
  const old = new Map(kept.path.map((id, index) => [id, kept.names[index]!] as const));
  return { ...kept, path, names: path.map((id) => nameOf(id) ?? old.get(id) ?? HIDDEN_CATEGORY) };
}

/** Writes down what counts at once; answers the Offers whose seller has to be told first. */
async function followPage(
  { deps, context, now, startsAt, differences, back }: Run,
  {
    offers,
    next,
  }: { readonly offers: readonly CommissionOffer[]; readonly next: Id<'Offer'> | null },
  after: Id<'Offer'> | null,
  nameOf: NameOf,
): Promise<readonly Waiting[]> {
  const { market } = context;
  return locked(deps, context, async () => {
    const written = await deps.offerCategories.of(
      market,
      offers.map(({ offerId }) => offerId),
    );
    const own = await deps.sellerSettings.ratesOf(market, [
      ...new Set(offers.map(({ sellerId }) => sellerId)),
    ]);
    const tell: Waiting[] = [];
    const write: OfferCategory[] = [];
    for (const offer of offers) {
      const { offerId, sellerId, path } = offer;
      // In no category for now: it keeps what it pays, and is followed once it is in one again.
      if (path.length === 0) continue;
      const kept = written.get(offerId);
      const since = laterOf(kept?.since ?? null, offer.categorySince);
      const here = { offerId, sellerId, path, names: namesOf(path, nameOf), since, move: null };
      if (kept === undefined) {
        write.push(here);
        continue;
      }
      const step = categoryStep(differences, kept, path, now, startsAt);
      if (step === 'none') {
        if (since !== kept.since) write.push({ ...kept, since });
        continue;
      }
      const ownRates = own.get(sellerId);
      // A category is nothing to a seller with a rate of its own, and its own choice needs no notice.
      const atOnce =
        step === 'adopt' ||
        (ownRates !== undefined && valueAt(ownRates, now) !== null) ||
        // Chosen since the last run: a merge or a move of the category itself later on is not the seller's.
        (offer.chosenBySeller && since !== kept.since && pathToldOf(kept, now)[0] !== path[0]);
      if (atOnce) {
        write.push(here);
        if (kept.move !== null) {
          const { id, startsAt: start } = kept.move;
          const left = back.get(id) ?? { products: new Set(), points: new Set() };
          left.products.add(offer.productId);
          for (const at of [now, start]) left.points.add(differenceAt(differences, path, at) ?? 0);
          back.set(id, left);
        }
      } else if (step === 'keep-start')
        write.push({ ...kept, since, move: { ...kept.move!, path } });
      else tell.push({ offer, kept });
    }
    await deps.offerCategories.replace(market, write);
    const found = new Set(offers.map(({ offerId }) => offerId));
    const gone = await deps.offerCategories.between(market, after, next);
    await deps.offerCategories.remove(
      market,
      gone.filter((offerId) => !found.has(offerId)),
    );
    return tell;
  });
}

/** One change for the products of a seller that went the same way, with the same effect. */
function changesOf(
  { deps, now, startsAt, differences }: Run,
  told: readonly Waiting[],
  nameOf: NameOf,
): readonly Change[] {
  const groups = new Map<string, Waiting[]>();
  const partsOf = ({ offer, kept }: Waiting) => {
    const from = keptNow(kept, now, nameOf);
    return {
      ...{ sellerId: offer.sellerId },
      ...movedBetween(from, { path: offer.path, names: namesOf(offer.path, nameOf) }),
      beforeBps: differenceAt(differences, from.path, startsAt) ?? 0,
      afterBps: differenceAt(differences, offer.path, startsAt) ?? 0,
    };
  };
  for (const waiting of told) {
    const key = JSON.stringify(partsOf(waiting));
    const group = groups.get(key) ?? [];
    group.push(waiting);
    groups.set(key, group);
  }
  return [...groups.values()].map((waiting) => ({
    waiting,
    move: {
      id: deps.ids.next<'CategoryMove'>(),
      ...partsOf(waiting[0]!),
      products: productsOf(waiting),
      ...{ createdAt: now, startsAt, cancelled: null },
    },
  }));
}

/**
 * Cancels what no Offer waits for any more. Its seller is told that the commission stays only when it is true
 * of every product: not when some were deleted, or now pay something else, or went back in an earlier run.
 */
async function cancelLeft(
  { offerCategories, clock }: CategoryMoveDependencies,
  { market }: CallContext,
  back: WentBack,
): Promise<number> {
  const at = clock.now();
  const left = await offerCategories.withoutOffers(market, at);
  for (const { id, products, beforeBps } of left) {
    const went = back.get(id);
    const told =
      went !== undefined &&
      went.products.size === products &&
      [...went.points].every((points) => points === beforeBps);
    await offerCategories.cancelMove(market, id, { at, told });
  }
  return left.length;
}
