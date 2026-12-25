import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MAX_PAGE_SIZE, type SearchValidationFailed } from '../../domain/search-query';
import { parseShelfQuery, type ShelfRequest } from '../../domain/shelf-query';
import type { OfferHit } from '../../domain/offer-document';
import { matchingUnits, matchVariants } from '../../domain/variant-match';
import type { Money } from '@mondapac/shared-kernel';
import type { ShelfDependencies } from '../shelf-dependencies';
import { withPrimaryImages } from '../product-images';
import { withCardFacts, type CardFacts } from '../card-facts';
import { cardSalesOf, type CardSale } from '../sale-facts';
import type { ProductSearchItem, ProductSearchItemFacts } from './search-products.use-case';

/** How many ranked Offers are asked of ordering: enough to fill a shelf after drops. */
export const RANKED_DEPTH = 100;
/** How many documents in browse order are read to fill a short shelf. */
export const FILL_DEPTH = MAX_PAGE_SIZE + 1;

export interface ShelfPage {
  readonly items: readonly ProductSearchItem[];
}

/** A best seller with the price a card shows and the unit its add button carts (like search). */
export interface BestsellerItem extends ProductSearchItem, CardFacts {
  /** The lowest in-stock buyer price and whether the units differ ("From"); null when none. */
  readonly price: { readonly from: Money; readonly varies: boolean } | null;
  /** What the card shows instead of `price` while a sale makes a unit the cheapest one, or null. */
  readonly sale: CardSale | null;
  /** The only sellable unit, else null (the card then opens the product page). */
  readonly cartVariantId: Id<'Variant'> | null;
}

export interface BestsellersPage {
  readonly items: readonly BestsellerItem[];
}

export type ShelfFailure = SearchValidationFailed | { readonly code: 'search.unavailable' };

export const itemOf = ({
  offerId,
  productId,
  sellerId,
  name,
  shortText,
  categoryIds,
}: OfferHit): ProductSearchItemFacts => ({
  offerId,
  productId,
  sellerId,
  name,
  shortText,
  categoryIds,
});

/** Whether a hit is in one of these categories; every hit when there is no filter. */
export const inAnyOf = (categoryIds: readonly Id<'Category'>[] | null) => {
  if (categoryIds === null) return () => true;
  const wanted = new Set(categoryIds);
  return (hit: OfferHit) => hit.categoryIds.some((id) => wanted.has(id));
};

/**
 * `search.list-bestsellers`: the storefront's best-sellers shelf. Rule `anonymous`: no session,
 * the request's Market. Ordering ranks the Offers by paid order lines over its window (ids only);
 * the ranked Offers that are indexed (and in the category or one of its subcategories, when one is
 * asked; catalog's live tree, unreadable is `search.unavailable`) come first in rank
 * order; a short shelf is filled from search's browse order (the category's, or the Market's by
 * name). Every Offer is re-checked with catalog and sellers before it is shown; a source or check
 * that cannot be made is `search.unavailable`, never an unchecked list. Same item shape as the
 * search route: ids, text, categories, price and the card facts (seller name, seals, low stock).
 */
export class ListBestsellers extends UseCase<ShelfRequest, BestsellersPage, ShelfFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'search.list-bestsellers',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ShelfDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ShelfRequest,
  ): Promise<Result<BestsellersPage, ShelfFailure>> {
    const query = parseShelfQuery(input);
    if (!query.ok) return query;
    const { categoryId, limit } = query.value;
    const { market } = context;

    const categoryIds =
      categoryId === null ? null : await this.deps.categories.subtreeOf(context, categoryId);
    if (categoryId !== null && categoryIds === null) return err({ code: 'search.unavailable' });
    const ranked = await this.deps.sources.bestSellingOfferIds(context, RANKED_DEPTH);
    if (ranked === null) return err({ code: 'search.unavailable' });
    const read = await this.deps.unitOfWork.run(
      market,
      async () => {
        const documents = await this.deps.shelves.byOfferIds(market, ranked);
        const fill =
          categoryIds === null
            ? await this.deps.shelves.browseAll(market, FILL_DEPTH)
            : await this.deps.reader.search(market, {
                textSearchConfig: this.deps.policy.settings(market).textSearchConfig,
                text: null,
                categoryIds,
                limit: FILL_DEPTH,
                offset: 0,
              });
        return ok({ documents, fill });
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'search.unavailable' });

    const byId = new Map(read.value.documents.map((hit) => [hit.offerId, hit] as const));
    const inCategory = inAnyOf(categoryIds);
    const first = ranked.flatMap((offerId) => {
      const hit = byId.get(offerId);
      return hit !== undefined && inCategory(hit) ? [hit] : [];
    });
    const taken = new Set(first.map((hit) => hit.offerId));
    const candidates = [...first, ...read.value.fill.filter((hit) => !taken.has(hit.offerId))];
    const visible = await this.deps.visibility.visible(context, candidates);
    if (visible === null) return err({ code: 'search.unavailable' });
    const shown = candidates.filter((hit) => visible.has(hit.offerId)).slice(0, limit);
    const units = await this.deps.unitOfWork.run(
      market,
      () =>
        this.deps.sellUnits
          .sellUnitsOf(
            market,
            shown.map((hit) => hit.offerId),
          )
          .then(ok),
      { readOnly: true },
    );
    if (!units.ok) return err({ code: 'search.unavailable' });
    const facts = shown.map((hit) => {
      const own = units.value.get(hit.offerId);
      const match =
        own === undefined
          ? { price: null, cartVariantId: null }
          : matchVariants({ ...own, groups: [], price: null });
      return { ...itemOf(hit), price: match.price, cartVariantId: match.cartVariantId };
    });
    const pricedUnits = shown.map(({ offerId, sellerId, productId }) => {
      const own = units.value.get(offerId);
      return own === undefined
        ? []
        : matchingUnits({ ...own, groups: [], price: null }).map((unit) => ({
            ...unit,
            offerId,
            sellerId,
            productId,
          }));
    });
    const [pictured, described, sales] = await Promise.all([
      withPrimaryImages(this.deps.images, context, facts),
      withCardFacts(this.deps.cards, context, facts, (item) => item.cartVariantId),
      cardSalesOf(this.deps, context, pricedUnits),
    ]);
    const items = pictured.map((item, index) => {
      const { sellerName, badges, onlyLeft } = described[index]!;
      return { ...item, sale: sales[index] ?? null, sellerName, badges, onlyLeft };
    });
    return ok({ items });
  }
}
