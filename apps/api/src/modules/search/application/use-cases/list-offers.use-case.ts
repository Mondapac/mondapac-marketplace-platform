import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Money, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  entriesOf,
  facetsOf,
  parseOffersPageQuery,
  type OfferFacets,
  type OffersPageRequest,
  type OfferStore,
} from '../../domain/offers-page';
import { withCardFacts, type CardFacts } from '../card-facts';
import {
  LINE_PRODUCTS,
  lineProductKey,
  namedProducts,
  type OffersDependencies,
  type OffersReader,
  type StoreOfferLine,
} from '../offers-reader';
import type { WasAsk } from '../ports/was-price-check';
import type { StoreOfferWords } from '../ports/store-directory-sources';
import { withPrimaryImages } from '../product-images';
import { allowedWasPrices, type CardSale } from '../sale-facts';
import { itemOf, type ShelfFailure } from './list-bestsellers.use-case';
import type { ProductSearchItem } from './search-products.use-case';

/** The most offer lines of stores one answer holds. */
export const MAX_OFFER_LINES = 12;

/** A product that costs less now: like a special of the specials shelf, or on sale, or both. */
export interface OfferItem extends ProductSearchItem, CardFacts {
  /** The unit the offer is on, the cheapest one of the product that costs less. */
  readonly variantId: Id<'Variant'>;
  /** Its price by pricing: the special when it is on special. */
  readonly price: Money;
  readonly taxInclusive: boolean;
  /** The struck-through price beside `price`, only when the Market's was-price rule allows it. */
  readonly regularPrice: Money | null;
  /** What it costs now when a sale takes more off, or null. */
  readonly sale: CardSale | null;
  /** When the special ends; null when the product is only on sale. */
  readonly specialEndsAt: Temporal.Instant | null;
}

/** A store's own offer as a line to read. */
export interface OfferLine {
  readonly store: Pick<OfferStore, 'slug' | 'name'>;
  readonly words: StoreOfferWords;
  /** How many products of the store it is for; 0: any product of the store. */
  readonly productCount: number;
  /** The first of them; all of them for a bundle. */
  readonly products: readonly {
    readonly productId: Id<'Product'>;
    readonly name: string;
    /** How many of it one set of a bundle needs; null for the other kinds. */
    readonly quantity: number | null;
  }[];
}

export interface OffersPage {
  readonly items: readonly OfferItem[];
  readonly hasMore: boolean;
  /** Products under the filters; null when there may be more than the list looked at. */
  readonly total: number | null;
  readonly facets: OfferFacets;
  /** First page only, and only when no category is asked (a line is about a store). */
  readonly storeOffers: readonly OfferLine[];
  /** The Market's time zone, for the days the ends are written in. */
  readonly timeZone: string;
}

const higher = (before: Money | null, now: Money): before is Money =>
  before !== null && before.currency === now.currency && before.amount > now.amount;

/**
 * `search.list-offers`: every live offer of the Market a buyer can use (marketing plan PR 2.6). Rule
 * `anonymous`. Products that cost less now (a special price, or a sale every buyer gets), the stores
 * taking turns, filtered by category, by the store's area or to one store; and the stores' own
 * offers that are no price ("buy 2, get 1 free") as lines. Which products are on the list is
 * composed once a minute ({@link OffersReader}); every page is checked with catalog and sellers and
 * priced again, so a product whose offer has just ended only shortens the page. The platform's own
 * offers are not here (they are the popups' and sliders'), nor anything that needs a code.
 */
export class ListOffers extends UseCase<OffersPageRequest, OffersPage, ShelfFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'search.list-offers',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OffersDependencies,
    private readonly offers: OffersReader,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: OffersPageRequest,
  ): Promise<Result<OffersPage, ShelfFailure>> {
    const query = parseOffersPageQuery(input);
    if (!query.ok) return query;
    const { categoryId, area, store, limit, page } = query.value;
    const [composed, categoryIds] = await Promise.all([
      this.offers.composed(context, store),
      categoryId === null ? null : this.deps.categories.subtreeOf(context, categoryId),
    ]);
    if (composed === null || (categoryId !== null && categoryIds === null)) {
      return err({ code: 'search.unavailable' });
    }
    const filter = { categoryIds, area, store };
    const entries = entriesOf(composed.entries, filter);
    const start = (page - 1) * limit;
    const now = this.deps.clock.now().epochMilliseconds;
    const lines =
      page > 1 || categoryId !== null
        ? []
        : composed.lines
            .filter(
              ({ store: own, words: { endsAt } }) =>
                (area === null || own.areaCode === area) &&
                (store === null || own.slug === store) &&
                (endsAt === null || endsAt.epochMilliseconds > now),
            )
            .slice(0, MAX_OFFER_LINES);
    const [priced, told] = await Promise.all([
      this.items(
        context,
        entries.slice(start, start + limit).map(({ hit }) => hit),
      ),
      this.lines(context, lines),
    ]);
    if (priced === null) return err({ code: 'search.unavailable' });
    const { items } = priced;
    const { storeOffers } = told;
    // Nothing to show while a source did not answer is not "there are no offers".
    const unsure = composed.unsure || !priced.known || !told.known;
    if (unsure && items.length === 0 && storeOffers.length === 0) {
      return err({ code: 'search.unavailable' });
    }
    return ok({
      items,
      hasMore: entries.length > start + limit,
      total: composed.cut || unsure ? null : entries.length,
      facets: facetsOf(composed.entries, filter, composed.tops),
      storeOffers,
      timeZone: this.deps.policy.settings(context.market).timeZone,
    });
  }

  private async items(
    context: CallContext,
    hits: Parameters<OffersReader['visible']>[1],
  ): Promise<{ readonly items: readonly OfferItem[]; readonly known: boolean } | null> {
    const visible = await this.offers.visible(context, hits);
    const reduced = visible === null ? null : await this.offers.reducedUnits(context, visible.hits);
    if (visible === null || reduced === null) return null;
    const shown = visible.hits.flatMap((hit, index) => {
      const unit = reduced.units[index];
      return unit === null || unit === undefined ? [] : [{ hit, unit }];
    });
    // One question for each product: the regular price beside a special, or the price before a sale.
    const was = await allowedWasPrices(
      this.deps.wasPrice,
      context,
      shown.map(({ unit }): WasAsk | null => {
        const before = unit.special === null ? unit.price : unit.special.regularPrice;
        return higher(before, unit.sale?.price ?? unit.price) ? { ...unit, price: before } : null;
      }),
    );
    const items = shown.map(({ hit, unit }, index) => {
      const before = was[index] ?? null;
      return {
        ...itemOf(hit),
        variantId: unit.variantId,
        price: unit.price,
        taxInclusive: unit.taxInclusive,
        regularPrice: higher(before, unit.price) ? before : null,
        sale:
          unit.sale === null
            ? null
            : {
                from: unit.sale.price,
                varies: false,
                was: before,
                endsAt: unit.sale.endsAt,
                packDate: unit.sale.packDate,
              },
        specialEndsAt: unit.special?.endsAt ?? null,
      };
    });
    const [pictured, described] = await Promise.all([
      withPrimaryImages(this.deps.images, context, items),
      withCardFacts(this.deps.cards, context, items, (item) => item.variantId),
    ]);
    return {
      items: pictured.map((item, index) => {
        const { sellerName, badges, onlyLeft } = described[index]!;
        return { ...item, sellerName, badges, onlyLeft };
      }),
      known: visible.known && reduced.known,
    };
  }

  private async lines(
    context: CallContext,
    lines: readonly StoreOfferLine[],
  ): Promise<{ readonly storeOffers: readonly OfferLine[]; readonly known: boolean }> {
    const { found, known } = await this.offers.lineProducts(context, lines);
    const storeOffers = lines.flatMap(({ store, words, products }): OfferLine[] => {
      const asked = namedProducts({ words, products });
      const named = asked.flatMap((productId) => {
        const hit = found.get(lineProductKey(store.sellerId, productId));
        const quantity = words.setItems.find((item) => item.productId === productId)?.quantity;
        return hit === undefined ? [] : [{ productId, name: hit.name, quantity: quantity ?? null }];
      });
      // Its goods are not for sale (any more), or one of a bundle's: nobody can use it.
      const usable = words.setItems.length > 0 ? named.length === asked.length : named.length > 0;
      if (asked.length > 0 && !usable) return [];
      return [
        {
          store: { slug: store.slug, name: store.name },
          words,
          productCount: products.length,
          products: words.setItems.length > 0 ? named : named.slice(0, LINE_PRODUCTS),
        },
      ];
    });
    return { storeOffers, known };
  }
}
