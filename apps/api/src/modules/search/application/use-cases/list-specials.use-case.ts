import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Money, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { parseShelfQuery, type ShelfRequest } from '../../domain/shelf-query';
import type { ShelfSpecial } from '../ports/shelf-sources';
import type { SpecialsDependencies } from '../specials-dependencies';
import { withPrimaryImages } from '../product-images';
import { withCardFacts, type CardFacts } from '../card-facts';
import { inAnyOf, itemOf, type ShelfFailure } from './list-bestsellers.use-case';
import type { ProductSearchItem } from './search-products.use-case';

/** How many specials are asked of pricing: twice a full shelf, so one read stays cheap (Hassan M1). */
export const SPECIALS_DEPTH = 48;

/**
 * How many was-price checks run at once. Each is two short read-only units (promotions' Market
 * switch and pricing's days at price), so a full shelf never takes the whole pool (Hassan M1, was
 * price). A batched read is FE-20261125-specials-was-price-batch-read.
 */
export const WAS_PRICE_CONCURRENCY = 4;

/**
 * A shelf item on special: the search item plus the priced Variant, the special and, only when the
 * Market's was-price rule allows it, the regular price to show struck through (otherwise null).
 */
export interface SpecialItem extends ProductSearchItem, CardFacts {
  readonly variantId: Id<'Variant'>;
  readonly price: Money;
  readonly regularPrice: Money | null;
  readonly taxInclusive: boolean;
  readonly specialEndsAt: Temporal.Instant;
}

export interface SpecialsPage {
  readonly items: readonly SpecialItem[];
  /** Only when the request asked for a page: whether pricing has specials after it. */
  readonly hasMore?: boolean;
}

/**
 * `search.list-specials`: the storefront's specials shelf. Rule `anonymous`: no session, the
 * request's Market. Pricing answers the (Offer, Variant) keys whose effective price is a special
 * at its Clock's now, newest first, with the regular price beside it. A key whose Variant is not
 * a published sell unit is dropped (Hassan L1); an Offer appears once (its first remaining key).
 * Only indexed Offers (in the category or a subcategory, when one is asked) that catalog and sellers
 * still show are kept. A source or check that cannot be made is `search.unavailable`. Prices are
 * always Money (amount and currency); never Cost.
 *
 * The regular price is a reference price ("was"): it is answered only when it is above the special,
 * in the same currency, and `promotions`' was-price rule says the unit sold at it long enough (AU:
 * 28 of the last 90 days). Otherwise it is null and the special is shown on its own; a rule that
 * cannot be checked is null too (fail closed), never `search.unavailable`.
 */
export class ListSpecials extends UseCase<ShelfRequest, SpecialsPage, ShelfFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'search.list-specials',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SpecialsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ShelfRequest,
  ): Promise<Result<SpecialsPage, ShelfFailure>> {
    const query = parseShelfQuery(input);
    if (!query.ok) return query;
    const { categoryId, limit, page } = query.value;
    const { market } = context;

    const categoryIds =
      categoryId === null ? null : await this.deps.categories.subtreeOf(context, categoryId);
    if (categoryId !== null && categoryIds === null) return err({ code: 'search.unavailable' });
    const inCategory = inAnyOf(categoryIds);
    // A page reads `limit` candidates after the earlier pages, and one more to know if any follow.
    const read =
      page === null
        ? await this.deps.sources.specials(context, SPECIALS_DEPTH)
        : await this.deps.sources.specials(context, limit + 1, (page - 1) * limit);
    if (read === null) return err({ code: 'search.unavailable' });
    const hasMore = page !== null && read.length > limit;
    const specials = page === null ? read : read.slice(0, limit);
    const published = await this.deps.variants.published(context, [
      ...new Set(specials.map((special) => special.offerId)),
    ]);
    if (published === null) return err({ code: 'search.unavailable' });
    const firstOf = new Map<Id<'Offer'>, ShelfSpecial>();
    for (const special of specials) {
      if (firstOf.has(special.offerId)) continue;
      if (published.get(special.offerId)?.has(special.variantId) !== true) continue;
      firstOf.set(special.offerId, special);
    }
    const hits = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.shelves.byOfferIds(market, [...firstOf.keys()])),
      { readOnly: true },
    );
    if (!hits.ok) return err({ code: 'search.unavailable' });
    const byId = new Map(hits.value.map((hit) => [hit.offerId, hit] as const));
    const candidates = [...firstOf.keys()].flatMap((offerId) => {
      const hit = byId.get(offerId);
      return hit !== undefined && inCategory(hit) ? [hit] : [];
    });
    const visible = await this.deps.visibility.visible(context, candidates);
    if (visible === null) return err({ code: 'search.unavailable' });
    const shown = candidates.filter((hit) => visible.has(hit.offerId)).slice(0, limit);
    const specialsShown = shown.map((hit) => firstOf.get(hit.offerId) as ShelfSpecial);
    const wasPrices: (Money | null)[] = [];
    for (let start = 0; start < specialsShown.length; start += WAS_PRICE_CONCURRENCY) {
      const batch = specialsShown.slice(start, start + WAS_PRICE_CONCURRENCY);
      wasPrices.push(...(await Promise.all(batch.map((s) => this.wasPriceOf(context, s)))));
    }
    const withSpecials = shown.map((hit, index) => {
      const special = specialsShown[index] as ShelfSpecial;
      return {
        ...itemOf(hit),
        variantId: special.variantId,
        price: special.price,
        regularPrice: wasPrices[index] ?? null,
        taxInclusive: special.taxInclusive,
        specialEndsAt: special.endsAt,
      };
    });
    // The card carts the Variant the special is on: its low band is the card's "Only N left".
    const [pictured, described] = await Promise.all([
      withPrimaryImages(this.deps.images, context, withSpecials),
      withCardFacts(this.deps.cards, context, withSpecials, (item) => item.variantId),
    ]);
    const items = pictured.map((item, index) => {
      const { sellerName, badges, onlyLeft } = described[index]!;
      return { ...item, sellerName, badges, onlyLeft };
    });
    return ok(page === null ? { items } : { items, hasMore });
  }

  /** The regular price to show struck through beside the special, or null (see the class note). */
  private async wasPriceOf(context: CallContext, special: ShelfSpecial): Promise<Money | null> {
    const { price, regularPrice } = special;
    if (regularPrice.currency !== price.currency || regularPrice.amount <= price.amount) {
      return null;
    }
    const unit = { offerId: special.offerId, variantId: special.variantId };
    try {
      return (await this.deps.wasPrice.eligible(context, unit, regularPrice)) ? regularPrice : null;
    } catch {
      // A rule that cannot be checked is not a yes: the special is shown on its own.
      return null;
    }
  }
}
