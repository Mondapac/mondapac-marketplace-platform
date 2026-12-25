import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Temporal } from '@mondapac/shared-kernel';
import type { OfferHit } from '../domain/offer-document';
import { inTurns, topCategoriesOf, type OfferEntry, type OfferStore } from '../domain/offers-page';
import { matchingUnits } from '../domain/variant-match';
import type { BrandProducts } from './ports/brand-products';
import type { CategoryTreeSource } from './ports/category-tree';
import type { CandidateScope, OfferCandidatesReader } from './ports/offer-candidates.reader';
import {
  saleKeyOf,
  type SalePrices,
  type SaleScopeRef,
  type SaleUnitRef,
  type UnitSale,
} from './ports/sale-prices';
import type { SpecialPrices, UnitSpecial } from './ports/special-prices';
import type { StoreDirectorySources, StoreOfferWords } from './ports/store-directory-sources';
import type { StoreDocumentRepository } from './ports/store-document.repository';
import type { ShelfDependencies } from './shelf-dependencies';
import { soldStoreOffers } from './sold-store-offers';

/** How long one Market's composed list of offers is reused across requests. */
export const OFFERS_TTL_MS = 60_000;
/** How long a list without one of its sources is reused. */
export const OFFERS_DEGRADED_TTL_MS = 5_000;
/** The most products the list looks at, the newest listed: past it the page gives no total. */
export const MAX_OFFER_CANDIDATES = 1000;
/** Catalog and sellers take at most this many ids in one call. */
const VISIBLE_PART = 200;
/** How many of its products an offer line names. */
export const LINE_PRODUCTS = 3;

/** What the Offers page reads (marketing plan PR 2.6). */
export interface OffersDependencies extends ShelfDependencies {
  readonly clock: Clock;
  readonly candidates: OfferCandidatesReader;
  readonly prices: SpecialPrices;
  readonly directorySources: StoreDirectorySources;
  readonly storeDocuments: StoreDocumentRepository;
  readonly categoryTree: CategoryTreeSource;
  readonly brands: BrandProducts;
}

/** The unit of a product that costs less now, the cheapest one. */
export interface ReducedUnit extends SaleUnitRef {
  /** The special the price is, or null when only a sale lowers it. */
  readonly special: UnitSpecial | null;
  readonly sale: UnitSale | null;
}

/** An offer of a store that a buyer reads as a line, not as a price. */
export interface StoreOfferLine {
  readonly store: OfferStore;
  readonly words: StoreOfferWords;
  /** The products it is for that the store sells now; empty: any product of the store. */
  readonly products: readonly Id<'Product'>[];
}

export interface ComposedOffers {
  readonly entries: readonly OfferEntry[];
  readonly lines: readonly StoreOfferLine[];
  readonly tops: ReadonlyMap<Id<'Category'>, Id<'Category'>>;
  /** More products may be on offer than were looked at. */
  readonly cut: boolean;
  /** A source could not answer: reused only briefly. */
  readonly degraded: boolean;
}

const endOf = (at: Temporal.Instant | null): number => at?.epochMilliseconds ?? Infinity;

/**
 * Which products and stores have something for less now, for one Market. The list holds nothing of
 * a buyer (every read runs under rule `anonymous`), so it is composed once a minute and shared; its
 * prices are never kept: a page prices its own products again ({@link reducedUnits}). One
 * composition per Market runs at a time.
 */
export class OffersReader {
  readonly #cache = new Map<string, { readonly at: number; readonly composed: ComposedOffers }>();
  readonly #inFlight = new Map<string, Promise<ComposedOffers | null>>();

  constructor(private readonly deps: OffersDependencies) {}

  /** The Market's offers; null when pricing, catalog, sellers or the index cannot answer. */
  async composed(context: CallContext): Promise<ComposedOffers | null> {
    const now = this.deps.clock.now().epochMilliseconds;
    const key = `${context.market.marketId}:${context.market.tenantId}`;
    const cached = this.#cache.get(key);
    if (cached !== undefined) {
      const age = now - cached.at;
      const ttl = cached.composed.degraded ? OFFERS_DEGRADED_TTL_MS : OFFERS_TTL_MS;
      if (age >= 0 && age < ttl) return cached.composed;
    }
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

  /** Those of these documents a buyer may see now; null when that cannot be told. */
  async visible(
    context: CallContext,
    hits: readonly OfferHit[],
  ): Promise<readonly OfferHit[] | null> {
    const shown = new Set<Id<'Offer'>>();
    for (let at = 0; at < hits.length; at += VISIBLE_PART) {
      const part = await this.deps.visibility.visible(context, hits.slice(at, at + VISIBLE_PART));
      if (part === null) return null;
      for (const offerId of part) shown.add(offerId);
    }
    return hits.filter((hit) => shown.has(hit.offerId));
  }

  /**
   * For each document, in order, its cheapest in-stock unit that costs less now: a special price of
   * pricing, a sale of promotions, or both; null when no unit does. Null for the whole list when
   * the index or pricing cannot answer. Promotions that cannot answer give no sales.
   */
  async reducedUnits(
    context: CallContext,
    hits: readonly OfferHit[],
  ): Promise<readonly (ReducedUnit | null)[] | null> {
    if (hits.length === 0) return [];
    const { market } = context;
    const read = await this.deps.unitOfWork.run(
      market,
      async () =>
        ok(
          await this.deps.sellUnits.sellUnitsOf(
            market,
            hits.map((hit) => hit.offerId),
          ),
        ),
      { readOnly: true },
    );
    if (!read.ok) return null;
    const indexed = hits.map(({ offerId, sellerId, productId }) => {
      const own = read.value.get(offerId);
      const units = own === undefined ? [] : matchingUnits({ ...own, groups: [], price: null });
      return units.map((unit) => ({ ...unit, offerId, sellerId, productId }));
    });
    const prices = await this.deps.prices.specials(context, indexed.flat());
    if (prices === null) return null;
    const { currency } = this.deps.policy.settings(market);
    const units = indexed.map((own) =>
      own.map((unit) => {
        const special = prices.specials.get(saleKeyOf(unit)) ?? null;
        return special === null || special.price.currency !== currency
          ? { ...unit, special: null }
          : { ...unit, price: special.price, special };
      }),
    );
    const none: Awaited<ReturnType<SalePrices['of']>> = new Map();
    const sales = await this.deps.sales.of(context, units.flat()).catch(() => none);
    const cost = (unit: ReducedUnit): bigint => unit.sale?.price.amount ?? unit.price.amount;
    return units.map((own) =>
      own.reduce<ReducedUnit | null>((low, unit) => {
        const reduced = { ...unit, sale: sales.get(saleKeyOf(unit)) ?? null };
        if (reduced.sale === null && reduced.special === null) return low;
        return low === null || cost(reduced) < cost(low) ? reduced : low;
      }, null),
    );
  }

  async #compose(context: CallContext): Promise<ComposedOffers | null> {
    const { directorySources, sales, categoryTree } = this.deps;
    const [stores, specials, scopes, offers, tree] = await Promise.all([
      directorySources.stores(context),
      directorySources.offersOnSpecial(context),
      sales.scopes(context),
      directorySources.storeOffers(context),
      categoryTree.tree(context),
    ]);
    if (stores === null || specials === null) return null;
    const { market } = context;
    const storeOf = new Map(
      stores.map((store): [Id<'Seller'>, OfferStore] => [
        store.sellerId,
        {
          sellerId: store.sellerId,
          slug: store.slug,
          name: store.name,
          areaCode: store.serviceAreaCode,
          areaName: store.serviceAreaName,
        },
      ]),
    );
    const told = (offers ?? []).flatMap((offer) =>
      offer.terms === null || !storeOf.has(offer.sellerId)
        ? []
        : [{ ...offer, terms: offer.terms }],
    );
    const wanted = await Promise.all(
      (scopes ?? []).map((scope) => this.#candidateScope(context, scope)),
    );
    const read = await this.deps.unitOfWork.run(
      market,
      async () =>
        ok({
          hits: await this.deps.candidates.candidates(
            market,
            [...specials],
            wanted.filter((scope) => scope !== null),
            MAX_OFFER_CANDIDATES,
          ),
          sold: await soldStoreOffers(this.deps.storeDocuments, market, told),
          counts: await this.deps.storeDocuments.offerCounts(market, [
            ...new Set(told.map((offer) => offer.sellerId)),
          ]),
        }),
      { readOnly: true },
    );
    if (!read.ok) return null;
    const { hits, sold, counts } = read.value;
    const visible = await this.visible(
      context,
      hits.filter((hit) => storeOf.has(hit.sellerId)),
    );
    if (visible === null) return null;
    const reduced = await this.reducedUnits(context, visible);
    if (reduced === null) return null;
    const entries = visible.flatMap((hit, index) =>
      reduced[index] === null ? [] : [{ hit, store: storeOf.get(hit.sellerId)! }],
    );
    const lines = sold
      .filter(({ offer }) => (counts.get(offer.sellerId) ?? 0) > 0)
      .map(({ offer, products }): StoreOfferLine => ({
        store: storeOf.get(offer.sellerId)!,
        words: offer.terms,
        products,
      }))
      .sort(
        (a, b) =>
          endOf(a.words.endsAt) - endOf(b.words.endsAt) || (a.store.slug < b.store.slug ? -1 : 1),
      );
    return {
      entries: inTurns(entries, ({ store }) => store.sellerId),
      lines: inTurns(lines, ({ store }) => store.sellerId),
      tops: topCategoriesOf(tree ?? []),
      cut: hits.length === MAX_OFFER_CANDIDATES,
      degraded: scopes === null || wanted.includes(null) || offers === null || tree === null,
    };
  }

  /** Where a sale applies, in the index's own terms; null when its goods cannot be read. */
  async #candidateScope(context: CallContext, scope: SaleScopeRef): Promise<CandidateScope | null> {
    const { sellerIds, productIds, categoryIds, brandIds } = scope;
    if (productIds.length > 0) return { sellerIds, productIds, categoryIds: null };
    if (categoryIds.length > 0) {
      const trees = await Promise.all(
        categoryIds.map((id) => this.deps.categories.subtreeOf(context, id)),
      );
      const known = trees.filter((tree) => tree !== null).flat();
      return known.length === 0
        ? null
        : { sellerIds, productIds: null, categoryIds: [...new Set(known)] };
    }
    if (brandIds.length > 0) {
      const lists = await Promise.all(
        brandIds.map((id) => this.deps.brands.productIdsOfBrand(context, id)),
      );
      const known = lists.filter((list) => list !== null).flatMap((list) => list.productIds);
      return lists.includes(null) && known.length === 0
        ? null
        : { sellerIds, productIds: [...new Set(known)], categoryIds: null };
    }
    return { sellerIds, productIds: null, categoryIds: null };
  }

  /** The names of the first products of each line, by product, of what a buyer may see now. */
  async lineProducts(
    context: CallContext,
    lines: readonly StoreOfferLine[],
  ): Promise<ReadonlyMap<string, OfferHit>> {
    const { market } = context;
    const scopes = lines.flatMap(({ store, products }): CandidateScope[] =>
      products.length === 0
        ? []
        : [
            {
              sellerIds: [store.sellerId],
              productIds: products.slice(0, LINE_PRODUCTS),
              categoryIds: null,
            },
          ],
    );
    if (scopes.length === 0) return new Map();
    const read = await this.deps.unitOfWork.run(
      market,
      async () =>
        ok(await this.deps.candidates.candidates(market, [], scopes, MAX_OFFER_CANDIDATES)),
      { readOnly: true },
    );
    const visible = read.ok ? await this.visible(context, read.value) : null;
    return new Map(
      (visible ?? []).map((hit) => [lineProductKey(hit.sellerId, hit.productId), hit]),
    );
  }
}

export const lineProductKey = (sellerId: Id<'Seller'>, productId: Id<'Product'>): string =>
  `${sellerId}/${productId}`;
