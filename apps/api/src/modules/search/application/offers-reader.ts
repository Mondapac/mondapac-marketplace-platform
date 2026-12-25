import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Temporal } from '@mondapac/shared-kernel';
import type { OfferHit } from '../domain/offer-document';
import {
  inTurns,
  topCategoriesOf,
  withCategoriesBelow,
  type OfferEntry,
  type OfferStore,
} from '../domain/offers-page';
import type { NamedCategory } from '../domain/scope-counts';
import { matchingUnits } from '../domain/variant-match';
import type { BrandProducts } from './ports/brand-products';
import type { CategoryTreeSource } from './ports/category-tree';
import type {
  CandidateScope,
  OfferCandidate,
  OfferCandidatesReader,
} from './ports/offer-candidates.reader';
import { saleKeyOf, type SaleScopeRef, type SaleUnitRef, type UnitSale } from './ports/sale-prices';
import type { SpecialPrices, UnitSpecial } from './ports/special-prices';
import type {
  DirectoryStoreOffer,
  StoreDirectorySources,
  StoreOfferWords,
} from './ports/store-directory-sources';
import type { StoreDocumentRepository } from './ports/store-document.repository';
import type { ShelfDependencies } from './shelf-dependencies';
import { inTime, toldSalesOf } from './sale-facts';
import { soldStoreOffers } from './sold-store-offers';

/** How long one Market's composed list of offers is reused across requests. */
export const OFFERS_TTL_MS = 60_000;
/** How long a list without one of its sources is reused. */
export const OFFERS_DEGRADED_TTL_MS = 5_000;
/**
 * The most products the list looks at for the specials, and as many for the sales, the sellers taking
 * turns so that one large sale never hides another store: past it the page gives no total.
 */
export const MAX_OFFER_CANDIDATES = 1000;
/** The most documents each of the two is chosen from. */
export const MAX_OFFER_MATCHES = 10_000;
/** The most units priced for one list, in parts of {@link PRICE_PART} products. */
export const MAX_OFFER_UNITS = 5000;
const PRICE_PART = 200;
/** How many stores' own lists are kept at once (`?store=`). */
const MAX_STORE_LISTS = 100;
/** Brands of catalog read at the same time. */
const BRAND_READS = 8;
/** Sellers answers for at most this many ids in one call, and every hit can be another seller's. */
const VISIBLE_PART = 100;
/** How many of those calls run at the same time. */
const VISIBLE_READS = 4;
/** How long promotions may take over a whole composition before it goes on without sales. */
const SALES_BUDGET_MS = 2000;
/** How many of its products an offer line names; a bundle names them all, each is needed. */
export const LINE_PRODUCTS = 3;
/** How many are looked at to find them: the first ones may not be for sale any more. */
const LINE_CANDIDATES = 12;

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
  readonly taxInclusive: boolean;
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
  /** An offer may be missing because a source could not answer: an empty list is no "none". */
  readonly unsure: boolean;
}

/** What each product's cheapest reduced unit is, and whether promotions answered for all of them. */
export interface ReducedUnits {
  readonly units: readonly (ReducedUnit | null)[];
  readonly known: boolean;
  /** How many sell units were priced. */
  readonly priced: number;
  /** How long promotions took, in milliseconds. */
  readonly salesMs: number;
}

/** The documents a buyer may see now, and whether that was told for all of them. */
export interface VisibleHits {
  readonly hits: readonly OfferHit[];
  readonly known: boolean;
}

/** What a list is made from, read once for the Market and every store's own list. */
interface Sources {
  readonly storeOf: ReadonlyMap<Id<'Seller'>, OfferStore>;
  readonly specials: readonly Id<'Offer'>[];
  readonly scopes: readonly CandidateScope[];
  readonly told: readonly (DirectoryStoreOffer & { readonly terms: StoreOfferWords })[];
  readonly tops: ReadonlyMap<Id<'Category'>, Id<'Category'>>;
  readonly degraded: boolean;
  readonly unsure: boolean;
  /** Goods of a sale were cut short, so more may be on offer than the list says. */
  readonly cut: boolean;
}

interface Kept<T> {
  /** When it was true: a list is as old as the sources it is made from. */
  readonly at: number;
  readonly value: T;
}

const endOf = (at: Temporal.Instant | null): number => at?.epochMilliseconds ?? Infinity;

/**
 * Which products and stores have something for less now, for one Market or one of its stores. The
 * list holds nothing of a buyer (every read runs under rule `anonymous`), so it is composed once a
 * minute and shared; its prices are never kept: a page prices its own products again
 * ({@link reducedUnits}). One composition of a list runs at a time.
 */
export class OffersReader {
  readonly #lists = new Map<string, Kept<ComposedOffers>>();
  readonly #sources = new Map<string, Kept<Sources>>();
  readonly #inFlight = new Map<string, Promise<unknown>>();

  constructor(private readonly deps: OffersDependencies) {}

  /**
   * The offers of the Market, or of the store at this address (a store's own list looks at more of
   * its products); null when pricing, catalog, sellers or the index cannot answer.
   */
  async composed(context: CallContext, slug: string | null): Promise<ComposedOffers | null> {
    const market = `${context.market.marketId}:${context.market.tenantId}`;
    const kept = await this.#once(this.#sources, market, () => this.#readSources(context));
    if (kept === null) return null;
    const { value: sources, at } = kept;
    if (slug === null) {
      const list = await this.#once(
        this.#lists,
        market,
        () => this.#compose(context, sources, null),
        at,
      );
      return list?.value ?? null;
    }
    const store = [...sources.storeOf.values()].find((one) => one.slug === slug);
    // Only addresses of real stores are kept, so made-up ones cannot fill the memory.
    if (store === undefined) {
      return { ...sources, entries: [], lines: [], cut: false, unsure: false };
    }
    const list = await this.#once(
      this.#lists,
      `${market}:${store.sellerId}`,
      () => this.#compose(context, sources, store.sellerId),
      at,
    );
    return list?.value ?? null;
  }

  /**
   * The kept answer while it is fresh, else one new read however many ask. `since` is when what it is
   * made from was read; left out: now. An answer without one of its sources is kept briefly from the
   * moment it is ready, so a slow source never makes every request read again.
   */
  async #once<T extends { readonly degraded: boolean }>(
    kept: Map<string, Kept<T>>,
    key: string,
    read: () => Promise<T | null>,
    since?: number,
  ): Promise<Kept<T> | null> {
    const now = this.deps.clock.now().epochMilliseconds;
    const last = kept.get(key);
    if (last !== undefined) {
      const age = now - last.at;
      if (age >= 0 && age < (last.value.degraded ? OFFERS_DEGRADED_TTL_MS : OFFERS_TTL_MS)) {
        return last;
      }
    }
    const flightKey = `${kept === (this.#sources as unknown) ? 'sources' : 'list'}:${key}`;
    const running = this.#inFlight.get(flightKey) as Promise<Kept<T> | null> | undefined;
    if (running !== undefined) return running;
    const flight = (async () => {
      try {
        const value = await read();
        if (value === null) return null;
        const at = value.degraded ? this.deps.clock.now().epochMilliseconds : (since ?? now);
        const fresh = { at, value };
        kept.delete(key);
        kept.set(key, fresh);
        for (const oldest of kept.keys()) {
          if (kept.size <= MAX_STORE_LISTS) break;
          kept.delete(oldest);
        }
        return fresh;
      } finally {
        this.#inFlight.delete(flightKey);
      }
    })();
    this.#inFlight.set(flightKey, flight);
    return flight;
  }

  /**
   * Those of these documents a buyer may see now; null when that cannot be told. Sellers answers a
   * read of its own that failed with "none may sell", so a part of which nothing may be shown is not
   * `known`: it is never taken for "there is nothing".
   */
  async visible(context: CallContext, hits: readonly OfferHit[]): Promise<VisibleHits | null> {
    const parts = Array.from({ length: Math.ceil(hits.length / VISIBLE_PART) }, (_, part) =>
      hits.slice(part * VISIBLE_PART, (part + 1) * VISIBLE_PART),
    );
    const shown = new Set<Id<'Offer'>>();
    let known = true;
    for (let at = 0; at < parts.length; at += VISIBLE_READS) {
      const answers = await Promise.all(
        parts
          .slice(at, at + VISIBLE_READS)
          .map((part) => this.deps.visibility.visible(context, part)),
      );
      for (const answer of answers) {
        if (answer === null) return null;
        if (answer.size === 0) known = false;
        for (const offerId of answer) shown.add(offerId);
      }
    }
    return { hits: hits.filter((hit) => shown.has(hit.offerId)), known };
  }

  /**
   * For each document, in order, its cheapest in-stock unit that costs less now: a special price of
   * pricing, a sale of promotions, or both; null when no unit does. The price is always pricing's
   * price now, never the index's; a unit without one is left out. Null for the whole list when the
   * index or pricing cannot answer. Promotions that cannot answer, or are not asked (`withSales`
   * false), give no sales (`known` false).
   */
  async reducedUnits(
    context: CallContext,
    hits: readonly OfferHit[],
    withSales = true,
  ): Promise<ReducedUnits | null> {
    if (hits.length === 0) return { units: [], known: true, priced: 0, salesMs: 0 };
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
      return units.map(({ variantId }) => ({ variantId, offerId, sellerId, productId }));
    });
    const prices = await this.deps.prices.specials(context, indexed.flat());
    if (prices === null) return null;
    const { currency } = this.deps.policy.settings(market);
    const units = indexed.map((own) =>
      own.flatMap((unit) => {
        const key = saleKeyOf(unit);
        const now = prices.priced.get(key);
        return now === undefined || now.price.currency !== currency
          ? []
          : [{ ...unit, ...now, special: prices.specials.get(key) ?? null }];
      }),
    );
    const asked = units.flat();
    const started = performance.now();
    const { sales, known } = withSales
      ? await toldSalesOf(this.deps.sales, context, asked)
      : { sales: new Map<string, UnitSale>(), known: asked.length === 0 };
    const salesMs = performance.now() - started;
    const cost = (unit: ReducedUnit): bigint => unit.sale?.price.amount ?? unit.price.amount;
    return {
      units: units.map((own) =>
        own.reduce<ReducedUnit | null>((low, unit) => {
          const reduced = { ...unit, sale: sales.get(saleKeyOf(unit)) ?? null };
          if (reduced.sale === null && reduced.special === null) return low;
          return low === null || cost(reduced) < cost(low) ? reduced : low;
        }, null),
      ),
      known,
      priced: asked.length,
      salesMs,
    };
  }

  async #readSources(context: CallContext): Promise<Sources | null> {
    const { directorySources, sales, categoryTree } = this.deps;
    const [stores, specials, scopes, offers, tree] = await Promise.all([
      directorySources.stores(context),
      directorySources.offersOnSpecial(context),
      inTime(sales.scopes(context), null),
      inTime(directorySources.storeOffers(context), null),
      categoryTree.tree(context),
    ]);
    if (stores === null || specials === null) return null;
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
    const wanted = await this.#candidateScopes(context, scopes ?? [], tree);
    const unsure = scopes === null || offers === null || !wanted.known;
    return {
      storeOf,
      specials: [...specials],
      scopes: wanted.scopes,
      told: (offers ?? []).flatMap((offer) =>
        offer.terms === null || !storeOf.has(offer.sellerId)
          ? []
          : [{ ...offer, terms: offer.terms }],
      ),
      tops: topCategoriesOf(tree ?? []),
      degraded: unsure || tree === null,
      unsure,
      cut: wanted.cut,
    };
  }

  /**
   * Where the sales apply, in the index's own terms; not `known` when some goods cannot be read (in
   * time), `cut` when a brand has more products than catalog lists.
   */
  async #candidateScopes(
    context: CallContext,
    scopes: readonly SaleScopeRef[],
    tree: readonly NamedCategory[] | null,
  ): Promise<{
    readonly scopes: readonly CandidateScope[];
    readonly known: boolean;
    readonly cut: boolean;
  }> {
    // A brand of several sales is read once, a few brands at a time.
    const brandIds = [...new Set(scopes.flatMap((scope) => scope.brandIds))];
    const brands = new Map<Id<'Brand'>, readonly Id<'Product'>[]>();
    let known = scopes.every((scope) => scope.goodsKnown);
    let cut = false;
    let late = false;
    for (let at = 0; at < brandIds.length && !late; at += BRAND_READS) {
      const part = brandIds.slice(at, at + BRAND_READS);
      const lists = await Promise.all(
        part.map((brandId) => inTime(this.deps.brands.productIdsOfBrand(context, brandId), null)),
      );
      lists.forEach((list, index) => {
        // One that did not answer: the rest is not waited for either.
        if (list === null) late = true;
        if (list?.truncated === true) cut = true;
        brands.set(part[index]!, list?.productIds ?? []);
      });
    }
    if (late) known = false;
    const found = scopes.flatMap(
      ({ sellerIds, productIds, categoryIds, brandIds: named, goodsKnown }): CandidateScope[] => {
        if (productIds.length > 0) return [{ sellerIds, productIds, categoryIds: null }];
        if (categoryIds.length > 0) {
          if (tree === null) known = false;
          const below = withCategoriesBelow(tree ?? [], categoryIds);
          return below.length === 0 ? [] : [{ sellerIds, productIds: null, categoryIds: below }];
        }
        if (named.length > 0) {
          const products = [...new Set(named.flatMap((brandId) => brands.get(brandId) ?? []))];
          return products.length === 0
            ? []
            : [{ sellerIds, productIds: products, categoryIds: null }];
        }
        return goodsKnown ? [{ sellerIds, productIds: null, categoryIds: null }] : [];
      },
    );
    return { scopes: found, known, cut };
  }

  async #compose(
    context: CallContext,
    sources: Sources,
    sellerId: Id<'Seller'> | null,
  ): Promise<ComposedOffers | null> {
    const { market } = context;
    const { storeOf, specials, scopes, tops } = sources;
    const { candidates, shelves, storeDocuments } = this.deps;
    const told = sources.told.filter((offer) => sellerId === null || offer.sellerId === sellerId);
    const read = await this.deps.unitOfWork.run(
      market,
      async () => {
        // The specials have their own places: a sale of thousands of products takes none of them.
        const matches: (readonly OfferCandidate[])[] = [];
        for (const wanted of [
          { offerIds: specials, scopes: [], sellerId },
          { offerIds: [], scopes, sellerId },
        ]) {
          matches.push(await candidates.candidates(market, wanted, MAX_OFFER_MATCHES));
        }
        const chosen = matches.map((found) =>
          inTurns(
            found.filter((one) => storeOf.has(one.sellerId)),
            (one) => one.sellerId,
          ).slice(0, MAX_OFFER_CANDIDATES),
        );
        const offerIds = [...new Set(chosen.flat().map((one) => one.offerId))];
        const byId = new Map(
          (await shelves.byOfferIds(market, offerIds)).map((hit) => [hit.offerId, hit]),
        );
        // Over both, newest listed first again.
        const listedAt = new Map(chosen.flat().map((one) => [one.offerId, one.listedAt]));
        return ok({
          hits: offerIds
            .sort((a, b) => listedAt.get(b)! - listedAt.get(a)! || (a < b ? -1 : 1))
            .flatMap((offerId) => byId.get(offerId) ?? []),
          cut: matches.some((found, index) => found.length > chosen[index]!.length),
          sold: await soldStoreOffers(storeDocuments, market, told),
          counts: await storeDocuments.offerCounts(market, [
            ...new Set(told.map((offer) => offer.sellerId)),
          ]),
        });
      },
      { readOnly: true },
    );
    if (!read.ok) return null;
    const { hits, sold, counts } = read.value;
    const visible = await this.visible(context, hits);
    if (visible === null) return null;
    const inOrder = inTurns(visible.hits, (hit) => hit.sellerId);
    const entries: OfferEntry[] = [];
    let cut = read.value.cut || sources.cut;
    let units = 0;
    let salesKnown = true;
    let salesMs = 0;
    for (let at = 0; at < inOrder.length; at += PRICE_PART) {
      if (units >= MAX_OFFER_UNITS) {
        cut = true;
        break;
      }
      const part = inOrder.slice(at, at + PRICE_PART);
      // Promotions that did not answer once are not waited for again: the specials still are shown.
      const withSales = salesKnown && salesMs < SALES_BUDGET_MS;
      const reduced = await this.reducedUnits(context, part, withSales);
      if (reduced === null) return null;
      units += reduced.priced;
      salesMs += reduced.salesMs;
      salesKnown &&= reduced.known;
      part.forEach((hit, index) => {
        if (reduced.units[index] !== null) entries.push({ hit, store: storeOf.get(hit.sellerId)! });
      });
    }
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
    const known = visible.known && salesKnown;
    return {
      entries: inTurns(entries, ({ store }) => store.sellerId),
      lines: inTurns(lines, ({ store }) => store.sellerId),
      tops,
      cut,
      degraded: sources.degraded || !known,
      unsure: sources.unsure || !known,
    };
  }

  /**
   * The first products of each line that a buyer may see now, by product; not `known` when that
   * cannot be told.
   */
  async lineProducts(
    context: CallContext,
    lines: readonly StoreOfferLine[],
  ): Promise<{ readonly found: ReadonlyMap<string, OfferHit>; readonly known: boolean }> {
    const { market } = context;
    const scopes = lines.flatMap(({ store, words, products }): CandidateScope[] =>
      products.length === 0
        ? []
        : [
            {
              sellerIds: [store.sellerId],
              productIds: namedProducts({ words, products }),
              categoryIds: null,
            },
          ],
    );
    if (scopes.length === 0) return { found: new Map(), known: true };
    const read = await this.deps.unitOfWork.run(
      market,
      async () => {
        const found = await this.deps.candidates.candidates(
          market,
          { offerIds: [], scopes, sellerId: null },
          MAX_OFFER_CANDIDATES,
        );
        return ok(
          await this.deps.shelves.byOfferIds(
            market,
            found.map((one) => one.offerId),
          ),
        );
      },
      { readOnly: true },
    );
    const visible = read.ok ? await this.visible(context, read.value) : null;
    return {
      found: new Map(
        (visible?.hits ?? []).map((hit) => [lineProductKey(hit.sellerId, hit.productId), hit]),
      ),
      known: visible?.known ?? false,
    };
  }
}

/** The products a line may name: every one of a bundle, else the first ones. */
export const namedProducts = ({
  words,
  products,
}: Pick<StoreOfferLine, 'words' | 'products'>): readonly Id<'Product'>[] =>
  words.setItems.length > 0
    ? words.setItems.map((item) => item.productId)
    : products.slice(0, LINE_CANDIDATES);

export const lineProductKey = (sellerId: Id<'Seller'>, productId: Id<'Product'>): string =>
  `${sellerId}/${productId}`;
