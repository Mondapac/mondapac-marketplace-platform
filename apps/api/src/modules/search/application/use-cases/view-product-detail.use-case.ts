import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Money, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SearchValidationFailed } from '../../domain/search-query';
import type { ProductDetailDependencies } from '../product-detail-dependencies';
import type { ImageRef } from '../../domain/image-ref';
import { imageRefsOf } from '../product-images';
import { saleKeyOf, type SaleUnitRef, type UnitSale } from '../ports/sale-prices';
import { allowedWasPrices, salesOf } from '../sale-facts';
import { isLanguageCode } from '../../domain/language';
import {
  detailKeyOf,
  type DetailAxis,
  type DetailBadge,
  type DetailSeller,
  type DetailKey,
  type DetailSpecificationGroup,
  type DetailVariant,
  type DetailVariantType,
} from '../ports/product-detail-sources';

/** How many Offers of one product a page reads: a product with more is shown its first 20 by id. */
export const MAX_DETAIL_OFFERS = 20;
/** The most (Offer, Variant) keys asked of pricing and inventory: both refuse more than 200. */
export const MAX_DETAIL_KEYS = 200;
/** How long the page waits for the badge source: past it the page answers with no badge. */
export const BADGES_DEADLINE_MS = 1500;

export interface ProductDetailRequest {
  readonly productId: string;
  /** The buyer's language, for the attribute names and values only; absent: the Market's default. */
  readonly language?: string | undefined;
}

/** One sellable Variant of an Offer with its buyer price and public stock state. */
export interface ProductDetailUnit {
  readonly variantId: Id<'Variant'>;
  readonly label: string | null;
  /** The option of each of the page's `variantTypes`. */
  readonly axes: readonly DetailAxis[];
  readonly price: Money;
  readonly taxInclusive: boolean;
  readonly special: { readonly endsAt: Temporal.Instant } | null;
  /**
   * What one unit costs now while a sale makes it lower than `price` (promotions decides; marketing
   * plan PR 2.5); null without one.
   */
  readonly sale: UnitSale | null;
  /**
   * The price to show struck through beside the special or the sale; null unless the Market's
   * was-price rule allows it.
   */
  readonly regularPrice: Money | null;
  readonly stock: {
    readonly status: 'in-stock' | 'low' | 'out';
    readonly onlyLeft: number | null;
  };
}

/** A certification badge of an Offer (catalog's live answer, copied); display only. */
export type ProductDetailBadge = DetailBadge;

export interface ProductDetailOffer {
  readonly offerId: Id<'Offer'>;
  readonly sellerId: Id<'Seller'>;
  readonly seller: DetailSeller;
  readonly units: readonly ProductDetailUnit[];
  /** Certification badges asked live in this request; empty when none or when they cannot be had. */
  readonly badges: readonly ProductDetailBadge[];
}

export interface ProductDetail {
  readonly productId: Id<'Product'>;
  readonly name: string;
  readonly shortDescription: string | null;
  readonly description: string | null;
  readonly categoryIds: readonly Id<'Category'>[];
  /** The product's active brand (the brand page's slug and name), or null. */
  readonly brand: { readonly slug: string; readonly name: string } | null;
  /** The attribute values the page lists, grouped in catalog's order; empty when none. */
  readonly specifications: readonly DetailSpecificationGroup[];
  /** The product's public photos in the published revision's order, at most 8; may be empty. */
  readonly images: readonly ImageRef[];
  /**
   * The photos a Variant shows, for each sold Variant that picked some: the picked photos that are
   * public now (a taken-down or unknown pick is dropped), in the pick order, main photo first. A
   * Variant with no public pick is absent and shows the product's photos.
   */
  readonly variantImages: readonly {
    readonly variantId: Id<'Variant'>;
    readonly imageIds: readonly Id<'ProductImage'>[];
  }[];
  /**
   * How the buyer chooses between the sold Variants: the variant types with their display style and
   * only the options a sold Variant has, in display order. Empty when the page has nothing to choose
   * or the options do not name each sold Variant exactly once (the page then lists the labels).
   */
  readonly variantTypes: readonly DetailVariantType[];
  readonly offers: readonly [ProductDetailOffer, ...ProductDetailOffer[]];
}

export type ProductDetailFailure =
  | SearchValidationFailed
  | { readonly code: 'search.product-not-found' }
  | { readonly code: 'search.unavailable' };

/** What a buyer pays for one unit now: its sale price, else its price. */
const costOf = (unit: ProductDetailUnit): bigint => (unit.sale?.price ?? unit.price).amount;

/** The lowest unit price of an Offer: all its units are priced in the Market currency. */
const lowestOf = (offer: ProductDetailOffer): bigint =>
  offer.units.reduce(
    (lowest, unit) => (costOf(unit) < lowest ? costOf(unit) : lowest),
    costOf(offer.units[0]!),
  );

/** Lowest unit price first, ties by Offer id. */
function byLowestPrice(a: ProductDetailOffer, b: ProductDetailOffer): number {
  const [x, y] = [lowestOf(a), lowestOf(b)];
  if (x !== y) return x < y ? -1 : 1;
  return a.offerId < b.offerId ? -1 : a.offerId > b.offerId ? 1 : 0;
}

/** The variant types cut to the options of the sold Variants; empty when they cannot tell them apart. */
function variantTypesOf(
  types: readonly DetailVariantType[],
  sold: readonly DetailVariant[],
): DetailVariantType[] {
  if (sold.length < 2 || types.length === 0) return [];
  const optionOf = (variant: DetailVariant, code: string) =>
    variant.axes.find((axis) => axis.typeCode === code)?.optionCode;
  const combinations = new Set<string>();
  for (const variant of sold) {
    const chosen = types.map((type) => optionOf(variant, type.code));
    const listed = chosen.every((option, i) => types[i]!.options.some((o) => o.code === option));
    if (!listed || variant.axes.length !== types.length) return [];
    combinations.add(JSON.stringify(chosen));
  }
  if (combinations.size !== sold.length) return [];
  return types.map((type) => ({
    ...type,
    options: type.options.filter((option) =>
      sold.some((variant) => optionOf(variant, type.code) === option.code),
    ),
  }));
}

const NOT_FOUND = { code: 'search.product-not-found' } as const;
const UNAVAILABLE = { code: 'search.unavailable' } as const;

/**
 * `search.view-product-detail`: the buyer product page's data. Rule `anonymous`: no session, the
 * request's Market. The product's indexed Offers (at most {@link MAX_DETAIL_OFFERS}) that catalog
 * and sellers still show are the candidates; catalog gives the published content in the Market's
 * default locale (its attribute names and values in the asked `language`, one by one, else in the
 * default: the product's own name stays the one the page address is made of), and each candidate's published sell units that are also Variants of that content
 * are priced (pricing), given a public stock state (inventory, `status` and `onlyLeft` only, never
 * the exact count) and a seller (public store name and minimum order). A unit without a price in
 * the Market currency is dropped, an Offer without a priced unit is dropped, and Offers come
 * lowest unit price first, ties by Offer id. When the keys would exceed {@link MAX_DETAIL_KEYS}
 * the last Offers (by id) are left out before pricing. A product no Offer of which is left is
 * `search.product-not-found`; a source or check that cannot be made is `search.unavailable`.
 * The product's public photos (catalog's published revision only, taken down ones skipped, at
 * most 8) come with the answer; a photo source that cannot answer gives none, never an error.
 * Each Offer carries the certification badges catalog answers live for it (`offerBadges`); a badge
 * source that cannot answer leaves `badges` empty on every Offer and never fails the page.
 * Prices are always Money (amount and currency); never Cost.
 */
export class ViewProductDetail extends UseCase<
  ProductDetailRequest,
  ProductDetail,
  ProductDetailFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'search.view-product-detail',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ProductDetailDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ProductDetailRequest,
  ): Promise<Result<ProductDetail, ProductDetailFailure>> {
    const parsed = typeof input.productId === 'string' ? parseId<'Product'>(input.productId) : null;
    if (parsed === null || !parsed.ok) {
      return err({ code: 'validation.failed', fields: [{ path: 'productId', code: 'format' }] });
    }
    if (input.language !== undefined && !isLanguageCode(input.language)) {
      return err({ code: 'validation.failed', fields: [{ path: 'language', code: 'invalid' }] });
    }
    const productId = parsed.value;
    const { market } = context;
    const { locale, currency } = this.deps.policy.settings(market);

    const read = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.shelves.byProductId(market, productId, MAX_DETAIL_OFFERS)),
      { readOnly: true },
    );
    if (!read.ok) return err(UNAVAILABLE);
    const visible = await this.deps.visibility.visible(context, read.value);
    if (visible === null) return err(UNAVAILABLE);
    const candidates = read.value.filter((hit) => visible.has(hit.offerId));
    if (candidates.length === 0) return err(NOT_FOUND);

    const found = await this.deps.sources.product(context, productId, locale, input.language);
    if (found === null) return err(UNAVAILABLE);
    const { product } = found;
    if (product === null) return err(NOT_FOUND);

    const published = await this.deps.variants.published(
      context,
      candidates.map((hit) => hit.offerId),
    );
    if (published === null) return err(UNAVAILABLE);
    const keysOf = new Map<Id<'Offer'>, DetailKey[]>();
    let total = 0;
    for (const hit of candidates) {
      const sellUnits = published.get(hit.offerId);
      const keys = product.variants
        .filter((variant) => sellUnits?.has(variant.variantId) === true)
        .map((variant) => ({ offerId: hit.offerId, variantId: variant.variantId }));
      if (total + keys.length > MAX_DETAIL_KEYS) break;
      total += keys.length;
      keysOf.set(hit.offerId, keys);
    }
    const keys = [...keysOf.values()].flat();
    const offers = candidates.filter((hit) => keysOf.has(hit.offerId));
    const [prices, availability, sellers, imageRefs, badges] = await Promise.all([
      this.deps.sources.prices(context, keys),
      this.deps.sources.availability(context, keys),
      this.deps.sources.sellers(context, [...new Set(offers.map((hit) => hit.sellerId))]),
      imageRefsOf(this.deps.images, context, [{ productId, name: product.name }]),
      this.badgesOf(
        context,
        offers.map((hit) => hit.offerId),
      ),
    ]);
    if (prices === null || availability === null || sellers === null) return err(UNAVAILABLE);

    const variantOf = new Map(product.variants.map((variant) => [variant.variantId, variant]));
    const shown = offers.flatMap((hit) => {
      const units = (keysOf.get(hit.offerId) ?? []).flatMap((key): ProductDetailUnit[] => {
        const priced = prices.get(detailKeyOf(key));
        if (priced === undefined || priced.price.currency !== currency) return [];
        const stock = availability.get(detailKeyOf(key));
        return [
          {
            variantId: key.variantId,
            label: variantOf.get(key.variantId)?.label ?? null,
            axes: variantOf.get(key.variantId)?.axes ?? [],
            price: priced.price,
            taxInclusive: priced.taxInclusive,
            special: priced.special,
            sale: null,
            regularPrice: priced.regularPrice,
            stock: stock ?? { status: 'out', onlyLeft: null },
          },
        ];
      });
      if (units.length === 0) return [];
      const seller = sellers.get(hit.sellerId);
      return [
        {
          offerId: hit.offerId,
          sellerId: hit.sellerId,
          seller: seller ?? { storeName: null },
          units,
          badges: badges.get(hit.offerId) ?? [],
        },
      ];
    });
    const [first, ...rest] = (await this.withSales(context, productId, shown)).sort(byLowestPrice);
    if (first === undefined) return err(NOT_FOUND);
    const publicImages = new Set((imageRefs.get(productId) ?? []).map((image) => image.imageId));
    const soldVariants = new Set(shown.flatMap((hit) => hit.units.map((unit) => unit.variantId)));
    const variantImages = product.variants.flatMap((variant) => {
      const imageIds = variant.imageIds.filter((imageId) => publicImages.has(imageId));
      return soldVariants.has(variant.variantId) && imageIds.length > 0
        ? [{ variantId: variant.variantId, imageIds }]
        : [];
    });
    return ok({
      productId,
      name: product.name,
      shortDescription: product.shortDescription,
      description: product.description,
      categoryIds: product.categoryIds,
      brand: product.brand,
      specifications: product.specifications,
      images: imageRefs.get(productId) ?? [],
      variantImages,
      variantTypes: variantTypesOf(
        product.variantTypes,
        product.variants.filter((variant) => soldVariants.has(variant.variantId)),
      ),
      offers: [first, ...rest],
    });
  }

  /**
   * The Offers with what their units cost now: the sale prices, and the struck-through price only
   * where the was-price rule allows it. Neither read ever fails the page.
   */
  private async withSales(
    context: CallContext,
    productId: Id<'Product'>,
    offers: readonly ProductDetailOffer[],
  ): Promise<ProductDetailOffer[]> {
    const units = offers.flatMap(({ offerId, sellerId, units: own }) =>
      own.map((unit) => ({ ...unit, offerId, sellerId, productId })),
    );
    const sales = await salesOf(this.deps.sales, context, units satisfies readonly SaleUnitRef[]);
    // The page's first Offers come first: what is not answered in time is only not struck through.
    const was = await allowedWasPrices(
      this.deps.wasPrice,
      context,
      units.map((unit) => {
        const sale = sales.get(saleKeyOf(unit));
        const before = unit.regularPrice ?? (sale === undefined ? null : unit.price);
        const now = sale?.price ?? unit.price;
        return before === null || before.currency !== now.currency || before.amount <= now.amount
          ? null
          : { ...unit, price: before };
      }),
    );
    let index = 0;
    return offers.map((offer) => ({
      ...offer,
      units: offer.units.map((unit) => ({
        ...unit,
        sale: sales.get(saleKeyOf({ ...unit, offerId: offer.offerId })) ?? null,
        regularPrice: was[index++] ?? null,
      })),
    }));
  }

  /**
   * The badges per Offer. Badges fail closed and the page does not: a source that cannot answer,
   * throws, or is slower than {@link BADGES_DEADLINE_MS} gives no badge for any Offer.
   */
  private async badgesOf(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<ReadonlyMap<Id<'Offer'>, readonly ProductDetailBadge[]>> {
    let timer: NodeJS.Timeout | undefined;
    const none = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), BADGES_DEADLINE_MS);
    });
    try {
      return (await Promise.race([this.deps.sources.badges(context, offerIds), none])) ?? new Map();
    } catch {
      return new Map();
    } finally {
      clearTimeout(timer);
    }
  }
}
