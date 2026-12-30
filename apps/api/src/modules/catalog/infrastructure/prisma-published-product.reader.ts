import { isNetQuantityUnit, pickText } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  MarketTransaction,
  PrismaService,
} from '../../../platform/persistence/prisma.service';
import type { PublishedProductReader } from '../application/ports/published-product.reader';
import type { PublishedProduct } from '../contracts/catalog.facade';
import type { AttributeDataType } from '@mondapac/shared-kernel';
import type { FamilyGroup } from '../domain/attribute-family';
import {
  buildPublishedSpecifications,
  type SpecificationDefinition,
  type SpecificationOption,
} from '../domain/published-specifications';
import { variantCodeOf } from '../domain/product';
import { variantLabelIn } from '../domain/variant-labels';
import { asTexts } from './prisma-offer-listings.reader';
import { readVariantTypes } from './published-variant-types';
import { axisValuesOf, optionLabelsOf, readAxisFacts } from './variant-axis-values';

/**
 * {@link PublishedProductReader}: the product by `(market_id, id)` with status `published`, then
 * its published revision's texts, categories and variants, then the variant registry, then the
 * active brand of the product (by id; brands are shared by every Market), then the revision's
 * attribute values with its family revision's groups and the PUBLISHED revisions of the
 * definitions the groups name (names, options and `show_on_product_page` follow the published
 * definition, so an admin's change reaches the page at once), then the axes of the Variants with
 * their display settings. Up to fifteen statements, no join,
 * every one scoped by `market_id`; no image or tag is read.
 */
export class PrismaPublishedProductReader implements PublishedProductReader {
  constructor(
    private readonly prisma: PrismaService,
    /** The Market's measure units with labels (attributes A3), from its catalog settings. */
    private readonly units: (market: MarketContext) => ReadonlyArray<{
      readonly code: string;
      readonly labels: Readonly<Record<string, string>>;
    }>,
  ) {}

  async read(
    market: MarketContext,
    productId: Id<'Product'>,
    locales: {
      readonly requested: string;
      readonly fallback: string;
      readonly attributes?: string;
    },
  ): Promise<PublishedProduct | null> {
    // Attribute names and values may be asked in another language than the product's own texts.
    const named = {
      requested: locales.attributes ?? locales.requested,
      fallback: locales.fallback,
    };
    const tx = this.prisma.tx(market);
    const product = await tx.catalogProduct.findFirst({
      // A paused product is not shown (catalog design 4.1a).
      where: { marketId: market.marketId, id: productId, status: 'published', pausedAt: null },
      select: { publishedRevisionId: true, brandId: true, productCode: true },
    });
    if (product === null || product.publishedRevisionId === null) return null;
    const revisionId = product.publishedRevisionId;

    const texts = await tx.catalogProductRevisionText.findMany({
      where: { marketId: market.marketId, revisionId },
      select: { locale: true, name: true, shortDescription: true, description: true },
    });
    // The locale is picked once, by the name, so the texts of one product never mix locales.
    const picked = pickText(
      Object.fromEntries(texts.map((text) => [text.locale, text.locale])),
      locales.requested,
      locales.fallback,
    );
    const text = texts.find((row) => row.locale === picked);
    if (text === undefined) return null;
    const categories = await tx.catalogProductRevisionCategory.findMany({
      where: { marketId: market.marketId, revisionId },
      orderBy: [{ position: 'asc' }],
      select: { categoryId: true },
    });
    const revisionVariants = await tx.catalogProductRevisionVariant.findMany({
      where: { marketId: market.marketId, revisionId },
      orderBy: [{ position: 'asc' }],
      select: {
        variantId: true,
        position: true,
        labels: true,
        optionValues: true,
        gtin: true,
        imageIds: true,
        shippingWeightGrams: true,
        shippingLengthMm: true,
        shippingWidthMm: true,
        shippingHeightMm: true,
        netQuantityAmount: true,
        netQuantityUnit: true,
      },
    });
    const published = new Map(
      revisionVariants.length === 0
        ? []
        : (
            await tx.catalogProductVariant.findMany({
              where: {
                marketId: market.marketId,
                productId,
                id: { in: revisionVariants.map((row) => row.variantId) },
                state: 'published',
              },
              select: { id: true, variantNo: true },
            })
          ).map((row) => [row.id, row.variantNo] as const),
    );
    // The brand is shown only while it is active; a draft or archived one is no brand here.
    const brand =
      product.brandId === null
        ? null
        : await tx.catalogBrand.findFirst({
            where: { id: product.brandId, status: 'active' },
            select: { slug: true, name: true },
          });
    const family = await this.family(tx, market, revisionId);
    const specifications =
      family === null ? [] : await this.specifications(tx, market, family, named);
    const rowsShown = revisionVariants.filter((row) => published.has(row.variantId));
    const axisFacts = await readAxisFacts(
      tx,
      market.marketId,
      rowsShown.map((row) => row.optionValues),
    );
    const axisLists = axisValuesOf(axisFacts, named);
    const axisOrder = (family?.groups ?? []).flatMap((group) =>
      group.attributes.map((a) => a.code),
    );
    // One Variant leaves nothing to choose, so its types are not read.
    const variantTypes =
      rowsShown.length < 2
        ? []
        : await readVariantTypes(tx, market.marketId, axisFacts, axisOrder, named);
    const shown = rowsShown.map((row, index) => ({
      row,
      variantNo: published.get(row.variantId)!,
      axes: axisLists[index]!,
    }));
    return {
      productId,
      publishedRevisionId: revisionId as Id<'ProductRevision'>,
      name: text.name,
      shortDescription: text.shortDescription,
      description: text.description,
      categoryIds: categories.map((row) => row.categoryId as Id<'Category'>),
      variants: shown.map(({ row, variantNo, axes }, index) => {
        const labels = asTexts(row.labels);
        return {
          variantId: row.variantId as Id<'Variant'>,
          position: row.position,
          label:
            labels === null
              ? null
              : variantLabelIn(
                  labels,
                  optionLabelsOf(axisFacts, axisFacts.maps[index]!, axisOrder),
                  named,
                ),
          variantNo,
          variantCode: variantCodeOf(product.productCode, variantNo),
          axes,
          gtin: row.gtin,
          imageIds: row.imageIds as Id<'ProductImage'>[],
          shipping: {
            weightGrams: row.shippingWeightGrams,
            lengthMm: row.shippingLengthMm,
            widthMm: row.shippingWidthMm,
            heightMm: row.shippingHeightMm,
          },
          // CHECK keeps both set or both NULL and the unit in the kernel's list.
          netQuantity:
            row.netQuantityAmount === null || !isNetQuantityUnit(row.netQuantityUnit)
              ? null
              : { amount: Number(row.netQuantityAmount.toString()), unit: row.netQuantityUnit },
        };
      }),
      variantTypes,
      brand,
      specifications,
    };
  }

  /** The groups of the revision's family and the revision's attribute values; null when unreadable. */
  private async family(
    tx: MarketTransaction,
    { marketId }: MarketContext,
    revisionId: string,
  ): Promise<{ readonly groups: FamilyGroup[]; readonly values: unknown } | null> {
    const revision = await tx.catalogProductRevision.findFirst({
      where: { marketId, id: revisionId },
      select: { familyRevisionId: true, attributeValues: true },
    });
    if (revision === null) return null;
    const family = await tx.catalogAttributeFamilyRevision.findFirst({
      where: { marketId, id: revision.familyRevisionId },
      select: { groups: true },
    });
    if (family === null || !Array.isArray(family.groups)) return null;
    return {
      groups: family.groups as unknown as FamilyGroup[],
      values: revision.attributeValues,
    };
  }

  private async specifications(
    tx: MarketTransaction,
    market: MarketContext,
    family: { readonly groups: FamilyGroup[]; readonly values: unknown },
    locales: { readonly requested: string; readonly fallback: string },
  ) {
    const { marketId } = market;
    const { groups, values } = family;
    if (values === null || typeof values !== 'object' || Array.isArray(values)) return [];
    const codes = [...new Set(groups.flatMap((group) => group.attributes.map((a) => a.code)))];
    if (codes.length === 0) return [];
    const select = {
      id: true,
      code: true,
      dataType: true,
      localizable: true,
      status: true,
      publishedRevisionId: true,
      mergedIntoId: true,
    } as const;
    const listed = await tx.catalogAttributeDefinition.findMany({
      where: { marketId, code: { in: codes } },
      select,
    });
    // A merged attribute reads as its target (attributes A8), which the family need not list.
    const have = new Set(listed.map((row) => row.id));
    const targetIds = [
      ...new Set(
        listed.flatMap((row) =>
          row.mergedIntoId === null || have.has(row.mergedIntoId) ? [] : [row.mergedIntoId],
        ),
      ),
    ];
    const targets =
      targetIds.length === 0
        ? []
        : await tx.catalogAttributeDefinition.findMany({
            where: { marketId, id: { in: targetIds } },
            select,
          });
    const definitionRows = [...listed, ...targets];
    const mergeRows = await tx.catalogAttributeMergeOption.findMany({
      where: {
        marketId,
        sourceId: { in: listed.flatMap((row) => (row.mergedIntoId === null ? [] : [row.id])) },
      },
      select: { sourceId: true, sourceCode: true, targetCode: true },
    });
    const codeOfId = new Map(definitionRows.map((row) => [row.id, row.code] as const));
    const revisionIds = definitionRows.flatMap((row) =>
      row.publishedRevisionId === null ? [] : [row.publishedRevisionId],
    );
    if (revisionIds.length === 0) return [];
    const revisions = await tx.catalogAttributeDefinitionRevision.findMany({
      where: { marketId, id: { in: revisionIds } },
      select: { id: true, showOnProductPage: true, names: true, bounds: true },
    });
    const optionRows = await tx.catalogAttributeDefinitionRevisionOption.findMany({
      where: { marketId, revisionId: { in: revisionIds } },
      select: { revisionId: true, optionCode: true, labels: true, mergedInto: true },
    });
    const definitions = new Map<string, SpecificationDefinition>();
    for (const row of definitionRows) {
      const published = revisions.find((candidate) => candidate.id === row.publishedRevisionId);
      if (published === undefined) continue;
      const options = new Map<string, SpecificationOption>();
      for (const option of optionRows) {
        if (option.revisionId !== published.id) continue;
        options.set(option.optionCode, {
          labels: asTexts(option.labels) ?? {},
          mergedInto: option.mergedInto,
        });
      }
      const targetCode = row.mergedIntoId === null ? undefined : codeOfId.get(row.mergedIntoId);
      definitions.set(row.code, {
        mergedInto:
          targetCode === undefined
            ? null
            : {
                code: targetCode,
                options: new Map(
                  mergeRows
                    .filter((merge) => merge.sourceId === row.id)
                    .map((merge) => [merge.sourceCode, merge.targetCode] as const),
                ),
              },
        dataType: row.dataType as AttributeDataType,
        localizable: row.localizable,
        status: row.status as SpecificationDefinition['status'],
        showOnProductPage: published.showOnProductPage,
        names: asTexts(published.names) ?? {},
        options,
        ...measureDecimalsOf(row.dataType, published.bounds),
      });
    }
    return buildPublishedSpecifications({
      groups,
      values: values as Record<string, unknown>,
      definitions,
      locales,
      unitLabels: new Map(this.units(market).map((unit) => [unit.code, unit.labels] as const)),
    });
  }
}

/** A measure's decimal places from its published revision's `bounds.measure`; nothing otherwise. */
function measureDecimalsOf(dataType: string, bounds: unknown): { measureDecimals?: number } {
  if (dataType !== 'measure' || typeof bounds !== 'object' || bounds === null) return {};
  const settings = (bounds as Record<string, unknown>)['measure'];
  if (typeof settings !== 'object' || settings === null) return {};
  const decimals = (settings as Record<string, unknown>)['decimals'];
  return typeof decimals === 'number' && Number.isInteger(decimals)
    ? { measureDecimals: decimals }
    : {};
}
