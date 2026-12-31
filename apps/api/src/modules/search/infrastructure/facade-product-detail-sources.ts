import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CatalogFacade } from '../../catalog';
import type { InventoryFacade } from '../../inventory';
import type { PricingFacade } from '../../pricing';
import type { SellersFacade } from '../../sellers';
import {
  detailKeyOf,
  type DetailBadge,
  type DetailKey,
  type DetailPrice,
  type DetailProduct,
  type DetailSeller,
  type DetailStock,
  type ProductDetailSources,
} from '../application/ports/product-detail-sources';

/**
 * {@link ProductDetailSources} over the facades of catalog, pricing, inventory and sellers, each
 * called with the request's context unchanged. Any refusal or failure is `null`: the caller fails
 * closed. Inventory's exact `sellable` count is read nowhere: only `status` and `onlyLeft` pass.
 */
export class FacadeProductDetailSources implements ProductDetailSources {
  constructor(
    private readonly catalog: CatalogFacade,
    private readonly pricing: PricingFacade,
    private readonly inventory: InventoryFacade,
    private readonly sellersFacade: SellersFacade,
  ) {}

  async product(
    context: CallContext,
    productId: Id<'Product'>,
    locale: string,
    attributeLocale?: string,
  ): Promise<{ readonly product: DetailProduct | null } | null> {
    try {
      const result = await this.catalog.publishedProduct(
        context,
        productId,
        locale,
        attributeLocale,
      );
      if (!result.ok) return null;
      const published = result.value;
      if (published === null) return { product: null };
      return {
        product: {
          name: published.name,
          shortDescription: published.shortDescription,
          description: published.description,
          categoryIds: published.categoryIds,
          variants: published.variants.map(({ variantId, label, imageIds, axes }) => ({
            variantId,
            label,
            imageIds,
            axes: axes.map(({ attributeCode, optionCode }) => ({
              typeCode: attributeCode,
              optionCode,
            })),
          })),
          variantTypes: published.variantTypes.map((type) => ({
            code: type.code,
            name: type.name,
            displayStyle: type.displayStyle,
            options: type.options.map(({ code, label, swatch }) => ({ code, label, swatch })),
          })),
          brand: published.brand,
          // Field by field: nothing catalog might add later reaches the page unreviewed.
          specifications: published.specifications.map((group) => ({
            groupCode: group.groupCode,
            specifications: group.specifications.map(({ code, name, value }) => ({
              code,
              name,
              value,
            })),
          })),
        },
      };
    } catch {
      return null;
    }
  }

  async prices(
    context: CallContext,
    keys: readonly DetailKey[],
  ): Promise<ReadonlyMap<string, DetailPrice> | null> {
    if (keys.length === 0) return new Map();
    try {
      const result = await this.pricing.effectivePrices(context, keys);
      if (!result.ok) return null;
      const prices = new Map<string, DetailPrice>();
      for (const key of keys) {
        const found = result.value.get(`${key.offerId}/${key.variantId}`);
        if (found === undefined) continue;
        prices.set(detailKeyOf(key), {
          price: found.price,
          taxInclusive: found.taxInclusive,
          special:
            found.basis === 'special' && found.specialEndsAt !== null
              ? { endsAt: found.specialEndsAt }
              : null,
          regularPrice: found.basis === 'special' ? found.regularPrice : null,
        });
      }
      return prices;
    } catch {
      return null;
    }
  }

  async availability(
    context: CallContext,
    keys: readonly DetailKey[],
  ): Promise<ReadonlyMap<string, DetailStock> | null> {
    if (keys.length === 0) return new Map();
    try {
      const result = await this.inventory.availability(context, keys);
      if (!result.ok) return null;
      const stock = new Map<string, DetailStock>();
      for (const key of keys) {
        const found = result.value.get(`${key.offerId}/${key.variantId}`);
        if (found === undefined) continue;
        // "Only N left" is public only in the low band (Hassan L2): never a count otherwise.
        stock.set(detailKeyOf(key), {
          status: found.status,
          onlyLeft: found.status === 'low' ? found.onlyLeft : null,
        });
      }
      return stock;
    } catch {
      return null;
    }
  }

  async sellers(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, DetailSeller> | null> {
    if (sellerIds.length === 0) return new Map();
    try {
      const result = await this.sellersFacade.sellerSummaries(context, [...new Set(sellerIds)]);
      if (!result.ok) return null;
      const stores = await this.publicStores(context, [...new Set(sellerIds)]);
      const sellers = new Map<Id<'Seller'>, DetailSeller>();
      for (const summary of result.value) {
        const store = stores.get(summary.sellerId);
        sellers.set(summary.sellerId, {
          storeName: summary.storeName,
          ...store,
          ...('minimumOrder' in summary ? { minimumOrder: summary.minimumOrder ?? null } : {}),
        });
      }
      return sellers;
    } catch {
      return null;
    }
  }

  /**
   * The public page slug and logo of the published stores. A failure only leaves them out; when
   * only the logos cannot be read, the slugs still come.
   */
  private async publicStores(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, Pick<DetailSeller, 'storeSlug' | 'logo'>>> {
    try {
      const cards = await this.sellersFacade.publishedStoreCards(context, sellerIds);
      if (cards.ok) {
        return new Map(
          [...cards.value].map(([sellerId, { slug, logo }]) => [
            sellerId,
            {
              storeSlug: slug,
              ...(logo === null
                ? {}
                : { logo: { id: logo.id, width: logo.width, height: logo.height } }),
            },
          ]),
        );
      }
    } catch {
      // The slugs alone, below.
    }
    try {
      const slugs = await this.sellersFacade.publishedStoreSlugs(context, sellerIds);
      return slugs.ok
        ? new Map([...slugs.value].map(([sellerId, storeSlug]) => [sellerId, { storeSlug }]))
        : new Map();
    } catch {
      return new Map();
    }
  }

  async badges(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<ReadonlyMap<Id<'Offer'>, readonly DetailBadge[]> | null> {
    if (offerIds.length === 0) return new Map();
    try {
      const result = await this.catalog.offerBadges(context, offerIds);
      if (!result.ok) return null;
      const badges = new Map<Id<'Offer'>, readonly DetailBadge[]>();
      for (const [offerId, list] of result.value) {
        // Field by field: nothing catalog might add later reaches the page unreviewed.
        badges.set(
          offerId,
          list.map((badge) => ({
            typeCode: badge.typeCode,
            typeName: badge.typeName,
            artworkKey: badge.artworkKey,
            basis: badge.basis,
            sellerClaim: badge.sellerClaim,
            issuerName: badge.issuerName,
            validUntilLocalDate: badge.validUntilLocalDate,
            verifiedWithIssuer: badge.verifiedWithIssuer,
          })),
        );
      }
      return badges;
    } catch {
      return null;
    }
  }
}
