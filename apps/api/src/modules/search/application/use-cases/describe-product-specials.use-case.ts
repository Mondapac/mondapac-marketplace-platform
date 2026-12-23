import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Money, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OfferHit } from '../../domain/offer-document';
import type { SearchValidationFailed } from '../../domain/search-query';
import type { ProductSpecialsDependencies } from '../product-specials-dependencies';
import type { UnitSpecial } from '../ports/special-prices';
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

const keyOf = (offerId: Id<'Offer'>, variantId: Id<'Variant'>) => `${offerId}/${variantId}`;

/**
 * `search.describe-product-specials`: for each asked product, the lowest special a buyer can get
 * now (slider PR 1.5, a slide that follows a product on special). Rule `anonymous`. Only indexed
 * Offers that catalog and sellers still show and their published variants count (as the specials
 * shelf). A product with no such special is answered with `special: null`: the slide waits for the
 * next one. Pricing is read in parts of 200 keys; any source that does not answer makes the whole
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
    const visible =
      read.value.length === 0
        ? new Set<Id<'Offer'>>()
        : await this.deps.visibility.visible(context, read.value);
    if (visible === null) return err({ code: 'search.unavailable' });
    const shown = read.value.filter((hit) => visible.has(hit.offerId));
    const published =
      shown.length === 0
        ? new Map<Id<'Offer'>, ReadonlySet<Id<'Variant'>>>()
        : await this.deps.variants.published(
            context,
            shown.map((hit) => hit.offerId),
          );
    if (published === null) return err({ code: 'search.unavailable' });
    const units = shown.flatMap((hit) =>
      [...(published.get(hit.offerId) ?? [])].map((variantId) => ({ hit, variantId })),
    );
    const prices =
      units.length === 0
        ? { specials: new Map<string, UnitSpecial>(), priced: new Set<string>() }
        : await this.deps.prices.specials(
            context,
            units.map(({ hit, variantId }) => ({ offerId: hit.offerId, variantId })),
          );
    if (prices === null) return err({ code: 'search.unavailable' });

    const products = new Map<Id<'Product'>, ProductSpecialStanding>();
    for (const productId of unique) {
      const own = units.filter(({ hit }) => hit.productId === productId);
      const name = shown.find((hit) => hit.productId === productId)?.name ?? null;
      let lowest: { hit: OfferHit; variantId: Id<'Variant'>; special: UnitSpecial } | null = null;
      for (const { hit, variantId } of own) {
        const special = prices.specials.get(keyOf(hit.offerId, variantId));
        if (special === undefined || special.price.currency !== currency) continue;
        if (lowest === null || special.price.amount < lowest.special.price.amount) {
          lowest = { hit, variantId, special };
        }
      }
      if (lowest === null) {
        products.set(productId, { name, special: null });
        continue;
      }
      const priced = own.filter(({ hit, variantId }) =>
        prices.priced.has(keyOf(hit.offerId, variantId)),
      ).length;
      products.set(productId, {
        name,
        special: {
          price: lowest.special.price,
          was: await this.wasOf(context, lowest),
          from: priced > 1,
          taxInclusive: lowest.special.taxInclusive,
          endsAt: lowest.special.endsAt,
        },
      });
    }
    return ok({ products, timeZone });
  }

  /** The same unit's regular price, when the was-price rule allows it; otherwise null. */
  private async wasOf(
    context: CallContext,
    unit: { hit: OfferHit; variantId: Id<'Variant'>; special: UnitSpecial },
  ): Promise<Money | null> {
    const { price, regularPrice } = unit.special;
    if (
      regularPrice === null ||
      regularPrice.currency !== price.currency ||
      regularPrice.amount <= price.amount
    ) {
      return null;
    }
    try {
      const allowed = await this.deps.wasPrice.eligible(
        context,
        { offerId: unit.hit.offerId, variantId: unit.variantId },
        regularPrice,
      );
      return allowed ? regularPrice : null;
    } catch {
      return null;
    }
  }
}
