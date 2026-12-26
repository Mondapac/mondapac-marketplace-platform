import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { MAX_ACTIVE_OFFER_SELLER_IDS } from '../../catalog';
import type { KpiFailure } from '../../reporting';
import { MAX_BULK_SELLER_IDS } from '../../sellers';
import { reasonOf, RECENT_DAYS, type NotSellingReason } from '../domain/seller-map-reasons';
import { section } from './kpi-section';
import type { MapPart, MapViewer, SellerMapDependencies } from './seller-map-flow';

export interface NotSellingWhy {
  /** Null: it cannot be said (see `reasonOf`). */
  readonly reason: NotSellingReason | null;
  /** When the store's break ends by itself; null unless the reason is `paused`. */
  readonly pausedUntil: Temporal.Instant | null;
  /** The store's own zone, in which that moment is a date. */
  readonly pausedZone: string | null;
}

export interface NotSellingAnswer {
  /** False without the product key: then nobody is said to have no product, nor to be on sale. */
  readonly offersKnown: boolean;
  /** One entry for every seller asked. */
  readonly why: ReadonlyMap<string, NotSellingWhy>;
}

type Failed = { readonly code: 'access.unavailable' };
type Batch<T> = (
  ids: readonly Id<'Seller'>[],
) => Promise<Result<ReadonlyMap<Id<'Seller'>, T>, { readonly code: string }>>;

/** A bulk read in as many calls as its limit asks; one that fails or is refused fails the whole. */
async function readAll<T>(
  ids: readonly Id<'Seller'>[],
  max: number,
  read: Batch<T>,
): Promise<Result<ReadonlyMap<Id<'Seller'>, T>, KpiFailure>> {
  const all = new Map<Id<'Seller'>, T>();
  for (let from = 0; from < ids.length; from += max) {
    const answer = await read(ids.slice(from, from + max));
    if (!answer.ok) {
      const code = answer.error.code === 'access.denied' ? 'access.denied' : 'access.unavailable';
      return err({ code });
    }
    for (const [id, value] of answer.value) all.set(id, value);
  }
  return ok(all);
}

/**
 * Why each of these sellers, all approved and not selling, is not (seller map PR 5): `catalog` says how
 * many Offers they have on sale and asks its own key for it, `sellers` which stores are on a break
 * now. `error` when either read failed: a reason worked out from half of the facts would be a guess.
 */
export async function readReasons(
  deps: SellerMapDependencies,
  context: CallContext,
  viewer: MapViewer,
  sellers: readonly { readonly sellerId: Id<'Seller'>; readonly since: Temporal.Instant }[],
): Promise<Exclude<MapPart<NotSellingAnswer>, null>> {
  const ids = sellers.map(({ sellerId }) => sellerId);
  if (ids.length === 0) {
    return { status: 'ok', value: { offersKnown: viewer.products, why: new Map() } };
  }
  const [offers, breaks] = await Promise.all([
    viewer.products
      ? section('seller-map-offers', deps.timeoutMs, () =>
          readAll(ids, MAX_ACTIVE_OFFER_SELLER_IDS, (some) =>
            deps.catalog.activeOfferCounts(context, some),
          ),
        )
      : null,
    section('seller-map-breaks', deps.timeoutMs, () =>
      readAll(ids, MAX_BULK_SELLER_IDS, (some) => deps.sellers.storeBreaksOf(context, some)),
    ),
  ]);
  if (offers?.status === 'error' || breaks?.status !== 'ok') return { status: 'error' };
  const since = deps.clock.now().subtract({ hours: 24 * RECENT_DAYS });
  const why = new Map<string, NotSellingWhy>();
  for (const seller of sellers) {
    const store = breaks.value.get(seller.sellerId);
    const reason = reasonOf({
      activeOffers: offers === null ? null : (offers.value.get(seller.sellerId) ?? null),
      onBreak: store?.kind === 'break' ? true : store?.kind === 'none' ? false : null,
      recent: Temporal.Instant.compare(seller.since, since) > 0,
    });
    const paused = reason === 'paused' && store?.kind === 'break' ? store : null;
    why.set(seller.sellerId, {
      reason,
      pausedUntil: paused?.break.until ?? null,
      pausedZone: paused?.zone ?? null,
    });
  }
  return { status: 'ok', value: { offersKnown: offers !== null, why } };
}
