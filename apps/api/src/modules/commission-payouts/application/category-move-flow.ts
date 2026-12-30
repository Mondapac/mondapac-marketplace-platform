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
  type CategoryMove,
  type NamedPath,
  type OfferCategory,
} from '../domain/offer-category';
import { valueAt } from '../domain/market-commission';
import { HIDDEN_CATEGORY } from './category-difference-flow';
import type { CommissionPayoutsDependencies } from './commission-payouts-dependencies';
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
>;

export interface CategoryMovesFollowed {
  /** Offers looked at; 0 while no category has a difference. */
  readonly offers: number;
  /** Changes sellers have to be told of. */
  readonly scheduled: number;
  readonly cancelled: number;
}

/** Offers written per statement. */
const WRITE_BATCH = 500;

interface Waiting {
  readonly offer: CommissionOffer;
  readonly kept: OfferCategory;
}

/** Follows every Offer of the Market into its categories of now. One run at a time per Market. */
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
  if (!categoriesInUse(differences, now)) {
    // Every category costs the same. What was written down would be old when the next difference comes.
    const cancelled = await deps.unitOfWork.run<number, never>(market, async () => {
      await deps.offerCategories.clear(market);
      return ok(await cancelLeft(deps, context, now, new Set()));
    });
    return cancelled.ok ? ok({ ...nothing, cancelled: cancelled.value }) : cancelled;
  }
  const startsAt = earliestDay(WORSE_NOTICE_HOURS, now, settings.timeZone)
    .toZonedDateTime(settings.timeZone)
    .toInstant();
  const run = { deps, context, now, startsAt, differences };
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

  const changes = changesOf(run, told, nameOf);
  const replaced = new Set<Id<'CategoryMove'>>();
  for (const { move, waiting } of changes) {
    const done = await deps.unitOfWork.run<true, never>(market, async () => {
      await deps.offerCategories.addMove(market, move);
      for (let i = 0; i < waiting.length; i += WRITE_BATCH) {
        await deps.offerCategories.replace(
          market,
          waiting.slice(i, i + WRITE_BATCH).map(({ offer, kept }) => ({
            ...keptNow(kept, now, nameOf),
            sellerId: offer.sellerId,
            move: { id: move.id, path: offer.path, startsAt },
          })),
        );
      }
      return ok(true);
    });
    if (!done.ok) return done;
    for (const { kept } of waiting) if (kept.move !== null) replaced.add(kept.move.id);
  }
  const cancelled = await deps.unitOfWork.run<number, never>(market, async () =>
    ok(await cancelLeft(deps, context, now, replaced)),
  );
  if (!cancelled.ok) return cancelled;
  return ok({ offers, scheduled: changes.length, cancelled: cancelled.value });
}

interface Run {
  readonly deps: CategoryMoveDependencies;
  readonly context: CallContext;
  readonly now: Temporal.Instant;
  /** When a change that is told now starts. */
  readonly startsAt: Temporal.Instant;
  readonly differences: CategoryDifferences;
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
  { deps, context, now, startsAt, differences }: Run,
  {
    offers,
    next,
  }: { readonly offers: readonly CommissionOffer[]; readonly next: Id<'Offer'> | null },
  after: Id<'Offer'> | null,
  nameOf: NameOf,
): Promise<readonly Waiting[]> {
  const { market } = context;
  const done = await deps.unitOfWork.run<readonly Waiting[], never>(market, async () => {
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
      const here = { offerId, sellerId, path, names: namesOf(path, nameOf), move: null };
      if (kept === undefined) {
        write.push(here);
        continue;
      }
      const step = categoryStep(differences, kept, path, now, startsAt);
      if (step === 'none') continue;
      const ownRates = own.get(sellerId);
      // A category is nothing to a seller with a rate of its own, and its own choice needs no notice.
      const atOnce =
        step === 'adopt' ||
        (ownRates !== undefined && valueAt(ownRates, now) !== null) ||
        (offer.chosenBySeller && pathToldOf(kept, now)[0] !== path[0]);
      if (atOnce) write.push(here);
      else if (step === 'keep-start') write.push({ ...kept, move: { ...kept.move!, path } });
      else tell.push({ offer, kept });
    }
    await deps.offerCategories.replace(market, write);
    const found = new Set(offers.map(({ offerId }) => offerId));
    const gone = await deps.offerCategories.between(market, after, next);
    await deps.offerCategories.remove(
      market,
      gone.filter((offerId) => !found.has(offerId)),
    );
    return ok(tell);
  });
  return done.ok ? done.value : [];
}

/** One change for the products of a seller that went the same way, with the same effect. */
function changesOf(
  { deps, now, startsAt, differences }: Run,
  told: readonly Waiting[],
  nameOf: NameOf,
): readonly { readonly move: CategoryMove; readonly waiting: readonly Waiting[] }[] {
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
      products: new Set(waiting.map(({ offer }) => offer.productId)).size,
      ...{ createdAt: now, startsAt, cancelled: null },
    },
  }));
}

/** Cancels what no Offer waits for any more; its seller is told, unless another change took its place. */
async function cancelLeft(
  { offerCategories }: CategoryMoveDependencies,
  { market }: CallContext,
  now: Temporal.Instant,
  replaced: ReadonlySet<Id<'CategoryMove'>>,
): Promise<number> {
  const left = await offerCategories.withoutOffers(market, now);
  for (const id of left) {
    await offerCategories.cancelMove(market, id, { at: now, told: !replaced.has(id) });
  }
  return left.length;
}
