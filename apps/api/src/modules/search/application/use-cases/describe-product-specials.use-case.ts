import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Money, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OfferHit } from '../../domain/offer-document';
import type { SearchValidationFailed } from '../../domain/search-query';
import type { ProductSpecialsDependencies } from '../product-specials-dependencies';
import type { PricedNow, UnitSpecial } from '../ports/special-prices';
import type { WasAsk } from '../ports/was-price-check';
import { allowedWasPrices } from '../sale-facts';
import { MAX_DETAIL_OFFERS } from './view-product-detail.use-case';

/** The most products one read takes (a page holds at most 6 sliders of 30 slides). */
export const MAX_SPECIAL_PRODUCTS = 180;

/** The lowest special of a product now, as an offer slide writes it. */
export interface ProductSpecialNow {
  readonly price: Money;
  /** The regular price of the same seller's unit, only when the was-price rule allows it. */
  readonly was: Money | null;
  /** More than one sell unit (another variant or another seller) is priced: "From". */
  readonly from: boolean;
  readonly taxInclusive: boolean;
  readonly endsAt: Temporal.Instant;
}

/** A product an offer slide follows. `special` is null while no seller buyers can see has one. */
export interface ProductSpecialStanding {
  /** The product's indexed name (for the panel); null when no seller shows it now. */
  readonly name: string | null;
  readonly special: ProductSpecialNow | null;
}

export interface ProductSpecials {
  readonly products: ReadonlyMap<Id<'Product'>, ProductSpecialStanding>;
  /** The Market's zone, for writing the end. */
  readonly timeZone: string;
}

export type ProductSpecialsFailure =
  SearchValidationFailed | { readonly code: 'search.unavailable' };

/** The most ids catalog and sellers take in one call. */
export const ID_PART = 200;

/** Asks `read` for each part of at most {@link ID_PART} items; null when any part fails. */
async function inParts<T, R>(
  items: readonly T[],
  read: (part: readonly T[]) => Promise<R | null>,
): Promise<R[] | null> {
  const answers: R[] = [];
  for (let start = 0; start < items.length; start += ID_PART) {
    const answer = await read(items.slice(start, start + ID_PART));
    if (answer === null) return null;
    answers.push(answer);
  }
  return answers;
}

const keyOf = (offerId: Id<'Offer'>, variantId: Id<'Variant'>) => `${offerId}/${variantId}`;

interface SpecialUnit {
  readonly hit: OfferHit;
  readonly variantId: Id<'Variant'>;
  readonly special: UnitSpecial;
}

/** The same unit's regular price as a was-price question; null when it is not above the special. */
function wasAskOf(unit: SpecialUnit | null): WasAsk | null {
  if (unit === null) return null;
  const { price, regularPrice } = unit.special;
  if (
    regularPrice === null ||
    regularPrice.currency !== price.currency ||
    regularPrice.amount <= price.amount
  ) {
    return null;
  }
  const { offerId, sellerId, productId } = unit.hit;
  return { offerId, variantId: unit.variantId, sellerId, productId, price: regularPrice };
}

/**
 * `search.describe-product-specials`: for each asked product, the lowest special a buyer can get
 * now (slider PR 1.5, a slide that follows a product on special). Rule `anonymous`. Only indexed
 * Offers that catalog and sellers still show and their published variants count (as the specials
 * shelf). A product with no such special is answered with `special: null`: the slide waits for the
 * next one. Catalog, sellers and pricing are read in parts of 200; any source that does not answer makes the whole
 * read `search.unavailable` (the slides hide). The struck-through price is the regular price of the
 * same unit, and only when promotions' was-price rule allows it (a rule that cannot be checked is no).
 */
export class DescribeProductSpecials extends UseCase<
  { readonly productIds?: unknown },
  ProductSpecials,
  ProductSpecialsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'search.describe-product-specials',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ProductSpecialsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly productIds?: unknown },
  ): Promise<Result<ProductSpecials, ProductSpecialsFailure>> {
    const raw = Array.isArray(input?.productIds) ? (input.productIds as unknown[]) : null;
    if (raw === null || raw.length > MAX_SPECIAL_PRODUCTS) {
      return err({ code: 'validation.failed', fields: [{ path: 'productIds', code: 'format' }] });
    }
    const ids: Id<'Product'>[] = [];
    for (const value of raw) {
      const id = typeof value === 'string' ? parseId<'Product'>(value) : null;
      if (id === null || !id.ok) {
        return err({ code: 'validation.failed', fields: [{ path: 'productIds', code: 'format' }] });
      }
      ids.push(id.value);
    }
    const unique = [...new Set(ids)];
    const { market } = context;
    const { currency, timeZone } = this.deps.policy.settings(market);
    if (unique.length === 0) return ok({ products: new Map(), timeZone });

    const read = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.shelves.byProductIds(market, unique, MAX_DETAIL_OFFERS)),
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'search.unavailable' });
    // Catalog and sellers take at most 200 ids a call (`batch.too-large`): asked in parts.
    const visibleParts = await inParts(read.value, (part) =>
      this.deps.visibility.visible(context, part),
    );
    if (visibleParts === null) return err({ code: 'search.unavailable' });
    const visible = new Set(visibleParts.flatMap((part) => [...part]));
    const shown = read.value.filter((hit) => visible.has(hit.offerId));
    const publishedParts = await inParts(
      shown.map((hit) => hit.offerId),
      (part) => this.deps.variants.published(context, part),
    );
    if (publishedParts === null) return err({ code: 'search.unavailable' });
    const published = new Map(publishedParts.flatMap((part) => [...part]));
    const units = shown.flatMap((hit) =>
      [...(published.get(hit.offerId) ?? [])].map((variantId) => ({ hit, variantId })),
    );
    const prices =
      units.length === 0
        ? { specials: new Map<string, UnitSpecial>(), priced: new Map<string, PricedNow>() }
        : await this.deps.prices.specials(
            context,
            units.map(({ hit, variantId }) => ({ offerId: hit.offerId, variantId })),
          );
    if (prices === null) return err({ code: 'search.unavailable' });

    const standings = unique.map((productId) => {
      const own = units.filter(({ hit }) => hit.productId === productId);
      const name = shown.find((hit) => hit.productId === productId)?.name ?? null;
      let lowest: SpecialUnit | null = null;
      for (const { hit, variantId } of own) {
        const special = prices.specials.get(keyOf(hit.offerId, variantId));
        if (special === undefined || special.price.currency !== currency) continue;
        if (lowest === null || special.price.amount < lowest.special.price.amount) {
          lowest = { hit, variantId, special };
        }
      }
      const priced = own.filter(({ hit, variantId }) =>
        prices.priced.has(keyOf(hit.offerId, variantId)),
      ).length;
      return { productId, name, lowest, priced };
    });
    const was = await allowedWasPrices(
      this.deps.wasPrice,
      context,
      standings.map(({ lowest }) => wasAskOf(lowest)),
    );
    const products = new Map<Id<'Product'>, ProductSpecialStanding>(
      standings.map(({ productId, name, lowest, priced }, index) => [
        productId,
        {
          name,
          special:
            lowest === null
              ? null
              : {
                  price: lowest.special.price,
                  was: was[index] ?? null,
                  from: priced > 1,
                  taxInclusive: lowest.special.taxInclusive,
                  endsAt: lowest.special.endsAt,
                },
        },
      ]),
    );
    return ok({ products, timeZone });
  }
}
