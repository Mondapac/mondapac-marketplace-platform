import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  DIRECTORY_DEFAULT_SORT,
  DIRECTORY_DELIVERY_METHODS,
  DIRECTORY_MAX_PAGE,
  DIRECTORY_MAX_VALUES,
  DIRECTORY_PAGE_SIZE,
  DIRECTORY_SORTS,
  RATING_FILTER_MIN,
  directoryPage,
  storeNameMatcher,
  isMinimumBucketId,
  type DirectoryDeliveryMethod,
  type DirectoryPage,
  type DirectorySort,
  type DirectoryStore,
} from '../domain/store-directory';
import { MAX_PAGE_SIZE, parseSearchQuery } from '../domain/search-query';
import type { SearchPolicy } from './ports/search-policy';
import type { StoreDirectorySources } from './ports/store-directory-sources';
import type { StoreDocumentRepository } from './ports/store-document.repository';
import type { StoreSearchReader } from './ports/store-search.reader';

/** How long one Market's composed directory is reused across requests. */
export const STORE_DIRECTORY_TTL_MS = 60_000;

/** How long a degraded composition (a source other than sellers failed) is reused. */
export const STORE_DIRECTORY_DEGRADED_TTL_MS = 5_000;

/** The query as the transport hands it over: comma lists and numbers, not yet checked. */
export interface StoreDirectoryRequest {
  /** Text to find in the store name. */
  readonly q?: string | undefined;
  readonly type?: string | undefined;
  readonly cert?: string | undefined;
  readonly delivery?: string | undefined;
  readonly min?: string | undefined;
  readonly new?: string | undefined;
  readonly rating?: string | undefined;
  readonly free?: string | undefined;
  readonly offers?: string | undefined;
  readonly open?: string | undefined;
  readonly sort?: string | undefined;
  readonly page?: number | undefined;
  readonly pageSize?: number | undefined;
}

export type StoreDirectoryFailure =
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  | { readonly code: 'search.unavailable' };

export interface StoreDirectoryDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
  readonly storeDocuments: StoreDocumentRepository;
  readonly directorySources: StoreDirectorySources;
  /** The store name search of `search.search-stores`. */
  readonly index: StoreSearchReader;
  readonly policy: SearchPolicy;
}

const VALUE = /^[A-Za-z0-9_-]{1,64}$/u;

/** One comma list: well-formed values, each once, at most 20; a bad one is a field error. */
function listOf(
  raw: string | undefined,
  path: string,
  fields: { path: string; code: string }[],
  check: (value: string) => boolean = (value) => VALUE.test(value),
): string[] {
  if (raw === undefined || raw === '') return [];
  const values = [...new Set(raw.split(','))];
  if (values.length > DIRECTORY_MAX_VALUES) {
    fields.push({ path, code: 'too-many' });
    return [];
  }
  if (!values.every(check)) {
    fields.push({ path, code: 'format' });
    return [];
  }
  return values;
}

/** The name text, checked like the store search's `q` (2 to 100 characters); `null` when blank. */
function textOf(raw: string | undefined, fields: { path: string; code: string }[]): string | null {
  if (raw === undefined || raw.trim() === '') return null;
  const parsed = parseSearchQuery({ q: raw });
  if (parsed.ok) return parsed.value.text;
  fields.push(...parsed.error.fields);
  return null;
}

interface Composed {
  readonly stores: readonly DirectoryStore[];
  readonly ratingsOn: boolean;
  readonly freeDeliveryOn: boolean;
  readonly storeHoursOn: boolean;
  /** A source other than sellers failed: reused only briefly. */
  readonly degraded: boolean;
}

/** What only the signed-in buyer's own read adds (never the public one). */
export interface PersonalDirectoryInput {
  /** `1`: only the stores the buyer follows. */
  readonly following?: string | undefined;
  /** Which of these stores the buyer follows; `null` when that cannot be told now. */
  readonly followed: (
    sellerIds: readonly Id<'Seller'>[],
  ) => Promise<ReadonlySet<Id<'Seller'>> | null>;
}

/**
 * The read behind both store-directory use cases (the public one and the signed-in buyer's own):
 * checks the query, composes the Market's stores, matches the name text and builds the page. The
 * composition is the same for everyone and holds nothing of a buyer: every facade it reads runs
 * under rule `anonymous`, whose gate swaps the actor for the Market's anonymous one. It is cached
 * per Market for {@link STORE_DIRECTORY_TTL_MS}; filtering and counting run on it in memory. What a
 * buyer follows is read per request and never cached.
 */
export class StoreDirectoryReader {
  readonly #cache = new Map<string, { readonly at: number; readonly composed: Composed }>();
  readonly #inFlight = new Map<string, Promise<Composed | null>>();

  constructor(private readonly deps: StoreDirectoryDependencies) {}

  async page(
    context: CallContext,
    input: StoreDirectoryRequest,
    personal: PersonalDirectoryInput | null = null,
  ): Promise<Result<DirectoryPage, StoreDirectoryFailure>> {
    const fields: { path: string; code: string }[] = [];
    const types = listOf(input.type, 'type', fields);
    const certifications = listOf(input.cert, 'cert', fields);
    const delivery = listOf(input.delivery, 'delivery', fields, (value) =>
      (DIRECTORY_DELIVERY_METHODS as readonly string[]).includes(value),
    ) as DirectoryDeliveryMethod[];
    const minimums = listOf(input.min, 'min', fields, isMinimumBucketId);
    for (const flag of ['new', 'free', 'offers', 'open'] as const) {
      if (input[flag] !== undefined && input[flag] !== '1') {
        fields.push({ path: flag, code: 'one-of' });
      }
    }
    if (input.rating !== undefined && input.rating !== String(RATING_FILTER_MIN)) {
      fields.push({ path: 'rating', code: 'one-of' });
    }
    const text = textOf(input.q, fields);
    if (personal?.following !== undefined && personal.following !== '1') {
      fields.push({ path: 'following', code: 'one-of' });
    }
    const sort = input.sort ?? DIRECTORY_DEFAULT_SORT;
    if (!(DIRECTORY_SORTS as readonly string[]).includes(sort)) {
      fields.push({ path: 'sort', code: 'one-of' });
    }
    const page = input.page ?? 1;
    if (!Number.isSafeInteger(page) || page < 1 || page > DIRECTORY_MAX_PAGE) {
      fields.push({ path: 'page', code: 'range' });
    }
    const pageSize = input.pageSize ?? DIRECTORY_PAGE_SIZE.default;
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > DIRECTORY_PAGE_SIZE.max) {
      fields.push({ path: 'pageSize', code: 'range' });
    }
    if (fields.length > 0) return err({ code: 'validation.failed', fields });

    const composed = await this.#composed(context);
    if (composed === null) return err({ code: 'search.unavailable' });
    // A rating filter or order while ratings are off asks for something the Market does not show.
    if (!composed.ratingsOn && (input.rating !== undefined || sort === 'top-rated')) {
      return err({
        code: 'validation.failed',
        fields: [{ path: input.rating !== undefined ? 'rating' : 'sort', code: 'ratings-off' }],
      });
    }
    const following = personal?.following === '1';
    const [named, followed] = await Promise.all([
      text === null ? null : this.#named(context, composed.stores, text),
      personal === null ? null : personal.followed(composed.stores.map((s) => s.sellerId)),
    ]);
    // The buyer asked for the stores they follow: without them no list is right.
    if (following && followed === null) return err({ code: 'search.unavailable' });
    return ok(
      directoryPage(
        composed.stores,
        {
          filters: {
            types,
            certifications,
            delivery,
            minimums,
            newStores: input.new === '1',
            ratingAtLeast: input.rating === undefined ? null : RATING_FILTER_MIN,
            freeDelivery: input.free === '1',
            offers: input.offers === '1',
            // Without hours the filter is not on offer (its facet is null): it hides no store.
            openNow: input.open === '1' && composed.storeHoursOn,
            named,
            followed,
            following,
          },
          sort: sort as DirectorySort,
          page,
          pageSize,
        },
        this.deps.clock.now(),
        {
          ratings: composed.ratingsOn,
          freeDelivery: composed.freeDeliveryOn,
          storeHours: composed.storeHoursOn,
        },
      ),
    );
  }

  /**
   * The stores a text names: a name whose words start with the typed words, or a hit of the store
   * search index (`search.search-stores`' read, which also knows word forms: "butchers" finds
   * "Butcher"). The index only adds hits, so when it cannot answer the names alone decide.
   */
  async #named(
    context: CallContext,
    stores: readonly DirectoryStore[],
    text: string,
  ): Promise<ReadonlySet<Id<'Seller'>>> {
    const matches = storeNameMatcher(text);
    const named = new Set(stores.filter((s) => matches(s.name)).map((s) => s.sellerId));
    const { market } = context;
    try {
      const { textSearchConfig } = this.deps.policy.settings(market);
      const hits = await this.deps.unitOfWork.run(
        market,
        async () =>
          ok(
            await this.deps.index.searchStores(market, {
              textSearchConfig,
              text,
              limit: MAX_PAGE_SIZE,
              offset: 0,
            }),
          ),
        { readOnly: true },
      );
      if (hits.ok) for (const hit of hits.value) named.add(hit.sellerId);
    } catch {
      // The names above still answer.
    }
    return named;
  }

  async #composed(context: CallContext): Promise<Composed | null> {
    const now = this.deps.clock.now().epochMilliseconds;
    const key = `${context.market.marketId}:${context.market.tenantId}`;
    const cached = this.#cache.get(key);
    if (cached !== undefined) {
      const age = now - cached.at;
      const ttl = cached.composed.degraded
        ? STORE_DIRECTORY_DEGRADED_TTL_MS
        : STORE_DIRECTORY_TTL_MS;
      if (age >= 0 && age < ttl) return cached.composed;
    }
    // One composition per Market at a time: concurrent cold requests share it (single flight).
    const running = this.#inFlight.get(key);
    if (running !== undefined) return running;
    const flight = (async () => {
      try {
        const composed = await this.#compose(context);
        if (composed !== null) this.#cache.set(key, { at: now, composed });
        return composed;
      } finally {
        this.#inFlight.delete(key);
      }
    })();
    this.#inFlight.set(key, flight);
    return flight;
  }

  async #compose(context: CallContext): Promise<Composed | null> {
    const sources = this.deps.directorySources;
    const stores = await sources.stores(context);
    if (stores === null) return null;
    const sellerIds = stores.map((store) => store.sellerId);
    const activityIds = [...new Set(stores.flatMap((store) => store.activityIds))];
    const [names, certificates, delivery, ratings, counts, popularity, free, offers, open] =
      await Promise.all([
        activityIds.length === 0
          ? new Map<Id<'BusinessActivity'>, { readonly code: string; readonly name: string }>()
          : sources.activityNames(context, activityIds),
        sources.certifications(context, sellerIds),
        sources.delivery(context, sellerIds),
        sources.ratings(context, sellerIds),
        this.#productCounts(context, sellerIds),
        sources.popularity(context, sellerIds),
        sources.freeDelivery(context, stores),
        this.#withOffers(context, sellerIds),
        sources.openTimes(context, sellerIds),
      ]);
    // Only reviews switched off turns ratings off; a failed read shows no rating but keeps the
    // rating filter and order (they then match or rank nothing) instead of refusing them.
    const ratingMap = ratings === 'off' ? null : ratings;
    const freeOver = free === 'off' ? null : free;
    return {
      ratingsOn: ratings !== 'off',
      // As for ratings: only no free delivery in the Market hides the filter, not a failed read.
      freeDeliveryOn: free !== 'off',
      // A failed read hides the filter as well: "no store is open" would be a wrong answer.
      storeHoursOn: open !== 'off' && open !== null,
      degraded:
        names === null ||
        certificates === null ||
        delivery === null ||
        ratings === null ||
        counts === null ||
        popularity === null ||
        free === null ||
        open === null ||
        offers.degraded,
      stores: stores.map((store): DirectoryStore => {
        const methods = delivery === null ? null : (delivery.get(store.sellerId) ?? []);
        return {
          sellerId: store.sellerId,
          slug: store.slug,
          name: store.name,
          serviceAreaCode: store.serviceAreaCode,
          serviceAreaName: store.serviceAreaName,
          sellingSince: store.sellingSince,
          firstApprovedAt: store.firstApprovedAt,
          ...(store.minimumOrder === undefined ? {} : { minimumOrder: store.minimumOrder }),
          logo: store.logo,
          activities: store.activityIds.flatMap((id) => {
            const label = names?.get(id);
            return label === undefined ? [] : [label];
          }),
          certifications: certificates?.get(store.sellerId) ?? [],
          delivery: methods,
          rating: ratingMap?.get(store.sellerId) ?? null,
          productCount: counts?.get(store.sellerId) ?? 0,
          // Free delivery is said only of a store known to deliver, never of a pickup-only one.
          freeDeliveryOver: methods?.some((method) => method !== 'pickup')
            ? (freeOver?.get(store.sellerId) ?? null)
            : null,
          hasOffers: offers.sellers.has(store.sellerId),
          popularity: popularity?.get(store.sellerId) ?? 0,
          openTimes: open === null || open === 'off' ? [] : (open.get(store.sellerId) ?? []),
        };
      }),
    };
  }

  /**
   * The stores with something a buyer can get for less now: an indexed (sellable) Offer on special,
   * or a discount of the store's own whose products it sells now. A source that cannot answer adds
   * no store.
   */
  async #withOffers(
    context: CallContext,
    sellerIds: readonly DirectoryStore['sellerId'][],
  ): Promise<{ readonly sellers: ReadonlySet<Id<'Seller'>>; readonly degraded: boolean }> {
    if (sellerIds.length === 0) return { sellers: new Set(), degraded: false };
    const [specials, discounts] = await Promise.all([
      this.deps.directorySources.offersOnSpecial(context),
      this.deps.directorySources.storeOffers(context),
    ]);
    const known = new Set(sellerIds);
    const own = (discounts ?? []).filter((offer) => known.has(offer.sellerId));
    const aimed = own.filter((offer) => offer.productIds.length > 0);
    const sellers = new Set(
      own.filter((offer) => offer.productIds.length === 0).map((offer) => offer.sellerId),
    );
    const { market } = context;
    try {
      const read = await this.deps.unitOfWork.run(
        market,
        async () =>
          ok({
            onSpecial: await this.deps.storeDocuments.sellersOfOffers(market, [
              ...(specials ?? []),
            ]),
            products: await this.deps.storeDocuments.productsOfSellers(
              market,
              [...new Set(aimed.map((offer) => offer.sellerId))],
              [...new Set(aimed.flatMap((offer) => offer.productIds))],
            ),
          }),
        { readOnly: true },
      );
      if (!read.ok) return { sellers, degraded: true };
      for (const sellerId of read.value.onSpecial) sellers.add(sellerId);
      for (const offer of aimed) {
        const sold = read.value.products.get(offer.sellerId);
        if (sold === undefined) continue;
        const has = (productId: Id<'Product'>) => sold.has(productId);
        if (offer.needsEveryProduct ? offer.productIds.every(has) : offer.productIds.some(has)) {
          sellers.add(offer.sellerId);
        }
      }
    } catch {
      return { sellers, degraded: true };
    }
    return { sellers, degraded: specials === null || discounts === null };
  }

  /** Indexed (sellable) Offers per store from search's own read model; none when it cannot answer. */
  async #productCounts(
    context: CallContext,
    sellerIds: readonly DirectoryStore['sellerId'][],
  ): Promise<ReadonlyMap<DirectoryStore['sellerId'], number> | null> {
    if (sellerIds.length === 0) return new Map();
    try {
      const read = await this.deps.unitOfWork.run(
        context.market,
        async () => ok(await this.deps.storeDocuments.offerCounts(context.market, sellerIds)),
        { readOnly: true },
      );
      return read.ok ? read.value : null;
    } catch {
      return null;
    }
  }
}
