import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  DIRECTORY_DELIVERY_METHODS,
  DIRECTORY_MAX_PAGE,
  DIRECTORY_MAX_VALUES,
  DIRECTORY_PAGE_SIZE,
  DIRECTORY_SORTS,
  RATING_FILTER_MIN,
  directoryPage,
  isMinimumBucketId,
  type DirectoryDeliveryMethod,
  type DirectoryPage,
  type DirectorySort,
  type DirectoryStore,
} from '../../domain/store-directory';
import type { StoreDirectorySources } from '../ports/store-directory-sources';
import type { StoreDocumentRepository } from '../ports/store-document.repository';

/** How long one Market's composed directory is reused across requests. */
export const STORE_DIRECTORY_TTL_MS = 60_000;

/** How long a degraded composition (a source other than sellers failed) is reused. */
export const STORE_DIRECTORY_DEGRADED_TTL_MS = 5_000;

/** The query as the transport hands it over: comma lists and numbers, not yet checked. */
export interface StoreDirectoryRequest {
  readonly type?: string | undefined;
  readonly cert?: string | undefined;
  readonly delivery?: string | undefined;
  readonly min?: string | undefined;
  readonly new?: string | undefined;
  readonly rating?: string | undefined;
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

interface Composed {
  readonly stores: readonly DirectoryStore[];
  readonly ratingsOn: boolean;
  /** A source other than sellers failed: reused only briefly. */
  readonly degraded: boolean;
}

/**
 * `search.store-directory` (storefront sellers page filters, phase 1): the buyer site's list of
 * every public store with its business activities, the certification types it holds now, its
 * delivery methods, its public rating and its product count, filtered, counted and ordered.
 * Rule `anonymous`; the Market is the request's. The stores come from sellers' published-store
 * directory (may sell now, public fields only); every other fact is read through its owner's
 * facade and degrades on its own (an empty list or `null`), so only sellers failing fails the read
 * (`search.unavailable`). Ratings are the same public summary the store page shows, only past the
 * Market minimum. Nothing about a buyer or a sale is read. The composed set is cached per Market
 * for {@link STORE_DIRECTORY_TTL_MS}; filtering and counting run on it in memory.
 */
export class ListStoreDirectory extends UseCase<
  StoreDirectoryRequest,
  DirectoryPage,
  StoreDirectoryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'search.store-directory',
    rule: { kind: 'anonymous' },
  };

  readonly #cache = new Map<string, { readonly at: number; readonly composed: Composed }>();
  readonly #inFlight = new Map<string, Promise<Composed | null>>();

  constructor(
    gate: UseCaseGate,
    private readonly deps: StoreDirectoryDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: StoreDirectoryRequest,
  ): Promise<Result<DirectoryPage, StoreDirectoryFailure>> {
    const fields: { path: string; code: string }[] = [];
    const types = listOf(input.type, 'type', fields);
    const certifications = listOf(input.cert, 'cert', fields);
    const delivery = listOf(input.delivery, 'delivery', fields, (value) =>
      (DIRECTORY_DELIVERY_METHODS as readonly string[]).includes(value),
    ) as DirectoryDeliveryMethod[];
    const minimums = listOf(input.min, 'min', fields, isMinimumBucketId);
    if (input.new !== undefined && input.new !== '1') fields.push({ path: 'new', code: 'one-of' });
    if (input.rating !== undefined && input.rating !== String(RATING_FILTER_MIN)) {
      fields.push({ path: 'rating', code: 'one-of' });
    }
    const sort = input.sort ?? 'name';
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
          },
          sort: sort as DirectorySort,
          page,
          pageSize,
        },
        this.deps.clock.now(),
        composed.ratingsOn,
      ),
    );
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
    const [names, certificates, delivery, ratings, counts] = await Promise.all([
      activityIds.length === 0
        ? new Map<Id<'BusinessActivity'>, { readonly code: string; readonly name: string }>()
        : sources.activityNames(context, activityIds),
      sources.certifications(context, sellerIds),
      sources.delivery(context, sellerIds),
      sources.ratings(context, sellerIds),
      this.#productCounts(context, sellerIds),
    ]);
    // Only reviews switched off turns ratings off; a failed read shows no rating but keeps the
    // rating filter and order (they then match or rank nothing) instead of refusing them.
    const ratingMap = ratings === 'off' ? null : ratings;
    return {
      ratingsOn: ratings !== 'off',
      degraded:
        names === null ||
        certificates === null ||
        delivery === null ||
        ratings === null ||
        counts === null,
      stores: stores.map((store): DirectoryStore => ({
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
        delivery: delivery === null ? null : (delivery.get(store.sellerId) ?? []),
        rating: ratingMap?.get(store.sellerId) ?? null,
        productCount: counts?.get(store.sellerId) ?? 0,
      })),
    };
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
